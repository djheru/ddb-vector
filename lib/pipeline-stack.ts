import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { StackProps } from "aws-cdk-lib";
import { Stack } from "aws-cdk-lib";
import {
  BuildSpec,
  CfnProject,
  ComputeType,
  LinuxBuildImage,
} from "aws-cdk-lib/aws-codebuild";
import { PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import {
  CodeBuildStep,
  CodePipeline,
  CodePipelineSource,
  ManualApprovalStep,
  ShellStep,
} from "aws-cdk-lib/pipelines";
import type { Construct } from "constructs";
import { AppStage } from "./app-stage";
import { ENVIRONMENT_TAG, SITE_DOMAINS, webDeployRoleNameOf } from "./stage-config";

// Schemathesis v3 CLI flags are used in ValidateDev. Schemathesis changed CLI
// flags between major versions; if this pin ever crosses a major version,
// re-check the flags against that version's documentation.
const SCHEMATHESIS_VERSION = "3.39.16";
const SCHEMATHESIS_MAX_EXAMPLES = 15;
// The route poll in ValidateDev: at most 90 tries, 2 seconds apart (3 minutes).
// It ends after 8 consecutive answers from the new deployment (16 seconds).
const ROUTE_POLL_ATTEMPTS = 90;
const ROUTE_POLL_INTERVAL_SECONDS = 2;
const ROUTE_POLL_REQUIRED_SUCCESSES = 8;

// The web build output and its archive. The files of the site must be at the
// top level of the archive, so the archive is made from inside web/dist.
const WEB_BUILD_DIRECTORY = "web/dist";
const WEB_ARCHIVE = `${WEB_BUILD_DIRECTORY}.zip`;

const WEB_LOCK_FILE = fileURLToPath(new URL("../web/package-lock.json", import.meta.url));
const PLAYWRIGHT_PACKAGE = "node_modules/@playwright/test";

/**
 * The Playwright container image has the browsers of exactly one Playwright
 * version, and the specs fail with any other version. The lock file names the
 * installed version, so the image tag follows a dependency update by itself.
 * `noble` is the Ubuntu 24.04 variant.
 */
const playwrightImage = (): string => {
  const lock = JSON.parse(readFileSync(WEB_LOCK_FILE, "utf8")) as {
    packages?: Record<string, { version?: string }>;
  };
  const version = lock.packages?.[PLAYWRIGHT_PACKAGE]?.version;
  if (!version) {
    throw new Error(`web/package-lock.json has no version for ${PLAYWRIGHT_PACKAGE}`);
  }
  return `mcr.microsoft.com/playwright:v${version}-noble`;
};

/**
 * Self-mutating CodePipeline: push to main -> Synth (backend tests, web tests
 * and build, cdk synth) -> Dev deploy -> ValidateDev and WebE2E -> DeployWebDev
 * -> manual approval -> Prod deploy -> DeployWebProd.
 */
export class PipelineStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps = {}) {
    super(scope, id, props);

    const connectionArn = this.node.tryGetContext("codestarConnectionArn") as
      | string
      | undefined;
    if (!connectionArn) {
      throw new Error(
        "Missing cdk.json context value codestarConnectionArn; create the GitHub connection once and paste its ARN (see README)",
      );
    }
    const repository =
      (this.node.tryGetContext("repository") as string | undefined) ??
      "OWNER/recipe-catalog-cdk";

    const source = CodePipelineSource.connection(repository, "main", {
      connectionArn,
    });

    // Unit tests and CDK assertions gate synthesis: a failing test means
    // nothing deploys. The web application has the same gate. Its build
    // generates the API types from openapi.yaml and checks the types, so a
    // contract change that breaks the web client stops here.
    const synth = new ShellStep("Synth", {
      input: source,
      commands: [
        "npm ci",
        "npm test",
        "npm --prefix web ci",
        "npm --prefix web test",
        "npm --prefix web run build",
        "npx cdk synth",
      ],
    });

    const pipeline = new CodePipeline(this, "Pipeline", {
      pipelineName: "Recipecatalog",
      synth,
      // Single account, single region; avoids the KMS key cost.
      crossAccountKeys: false,
      codeBuildDefaults: {
        buildEnvironment: { buildImage: LinuxBuildImage.AMAZON_LINUX_2023_5 },
        // The AL2023 image defaults to Node 18 when no runtime is selected,
        // which is too old for this toolchain (vitest 4 needs util.styleText,
        // Node >= 20.12). Selecting nodejs 24 makes the image install it via
        // its bundled n tool, matching the Lambda runtime and engines field.
        partialBuildSpec: BuildSpec.fromObject({
          version: "0.2",
          phases: { install: { "runtime-versions": { nodejs: 24 } } },
        }),
      },
    });

    const env = { account: this.account, region: this.region };
    const dev = new AppStage(this, "Dev", {
      stage: "dev",
      env,
      domain: SITE_DOMAINS.dev,
      webDeployRoleName: webDeployRoleNameOf("Dev"),
    });

    // ignored_auth is excluded: in this Schemathesis version it reports a
    // public operation that ignores a bad token, and four read operations are
    // public by design. smoke.ts asserts the 401 of every protected route
    // deterministically instead.
    // generation-allow-x00 false: NUL bytes in paths are rejected by the
    // CloudFront edge with an HTML error page before reaching the API,
    // which no JSON contract can describe. contrib-openapi-formats-uuid:
    // honor format uuid when generating the recipeId path parameter.
    // The token comes from the wrapper below, so this string must reach the
    // wrapper unexpanded: it goes inside single quotes.
    const schemathesisRun = `schemathesis run --checks all --exclude-checks ignored_auth --generation-allow-x00 false --contrib-openapi-formats-uuid --base-url "$API_URL" -H "Authorization: $ID_TOKEN" --hypothesis-max-examples ${SCHEMATHESIS_MAX_EXAMPLES} openapi/openapi.yaml`;

    const validateDev = new CodeBuildStep("ValidateDev", {
      input: source,
      envFromCfnOutputs: {
        API_URL: dev.apiUrl,
        API_BASE_URL: dev.apiBaseUrl,
        GRAPHQL_URL: dev.graphqlUrl,
        GRAPHQL_API_ID: dev.graphqlApiId,
        USER_POOL_ID: dev.userPoolId,
        USER_POOL_CLIENT_ID: dev.userPoolClientId,
      },
      commands: [
        // The readiness resource in the VectorIndex construct blocks the Dev
        // deployment until the vector index is ACTIVE, so this step needs no
        // index-readiness polling. Do not add any.
        // The AppSync api key id IS the key value (the da2-... string).
        'export GRAPHQL_API_KEY=$(aws appsync list-api-keys --api-id "$GRAPHQL_API_ID" --query "apiKeys[0].id" --output text)',
        // Fail here, not three commands later in smoke, if the fetch failed.
        '[ -n "$GRAPHQL_API_KEY" ] && [ "$GRAPHQL_API_KEY" != "None" ] || { echo "Failed to fetch the AppSync api key"; exit 1; }',
        "npm ci",
        // One exception: freshly deployed API Gateway routes are eventually
        // consistent, and CloudFormation cannot wait on them. A node that
        // still serves the old route table answers 403 Missing Authentication
        // Token. One bounded poll covers it: the NEWEST protected route
        // answers 401 to a request with no token when the route and its
        // authorizer are live. Keep this canary on the route added last.
        // One 401 proves one node only: on 2026-12-16 the smoke script met
        // nodes with the old deployment 40 seconds after the first 401. The
        // poll therefore needs consecutive answers, and any other answer
        // starts the count again.
        `ok=0; for i in $(seq 1 ${ROUTE_POLL_ATTEMPTS}); do if [ "$(curl -s -o /dev/null -w '%{http_code}' "\${API_URL}me/recipes")" = "401" ]; then ok=$((ok + 1)); else ok=0; echo "waiting for route propagation ($i)"; fi; [ "$ok" -ge ${ROUTE_POLL_REQUIRED_SUCCESSES} ] && break; sleep ${ROUTE_POLL_INTERVAL_SECONDS}; done`,
        `python3 -m pip install --user "schemathesis==${SCHEMATHESIS_VERSION}" || python3 -m pip install --user --break-system-packages "schemathesis==${SCHEMATHESIS_VERSION}"`,
        'export PATH="$HOME/.local/bin:$PATH"',
        // The REST API accepts a write only from a signed-in user. The wrapper
        // creates two users in the Dev pool, runs both commands with their
        // tokens in ID_TOKEN and ID_TOKEN_OTHER, and deletes the users and
        // their recipes at the end, also when a command fails.
        `npx tsx scripts/with-test-users.ts 'npx tsx scripts/smoke.ts' '${schemathesisRun}'`,
      ],
      rolePolicyStatements: [
        // The stage stacks deploy after this stack, so the pool has no ARN
        // that this policy can name. The tag condition limits the statement
        // to the pool of the Dev stage: no test user can exist in Prod.
        new PolicyStatement({
          actions: [
            "cognito-idp:AdminCreateUser",
            "cognito-idp:AdminSetUserPassword",
            "cognito-idp:AdminInitiateAuth",
            "cognito-idp:AdminDeleteUser",
          ],
          resources: [
            `arn:${this.partition}:cognito-idp:${this.region}:${this.account}:userpool/*`,
          ],
          conditions: {
            StringEquals: { [`aws:ResourceTag/${ENVIRONMENT_TAG}`]: dev.stageName },
          },
        }),
        // ListApiKeys supports no resource-level permissions (empty resource
        // type in the service authorization reference), so this must be "*";
        // an api-scoped ARN can never match and produces AccessDenied.
        new PolicyStatement({
          actions: ["appsync:ListApiKeys"],
          resources: ["*"],
        }),
      ],
    });

    // The Amplify app of a stage has no repository connection. This step
    // builds web/ with the outputs of the stage (Vite puts the VITE_ values
    // into the bundle at build time) and uploads the build to the branch of
    // that stage. The site and the API of a stage always come from one commit.
    const deployWeb = (id: string, stage: AppStage): CodeBuildStep => {
      // The app id is not known when this stack deploys, so this stack gives
      // the role no Amplify permission. The role has a fixed name, and the web
      // stack of the stage gives it the permissions on its own app
      // (WebDeployPolicy in web-hosting-stack.ts).
      const roleName = stage.webDeployRoleName;
      if (!roleName) {
        throw new Error(`Stage ${stage.stageName} has no web deploy role name for ${id}`);
      }
      const role = new Role(this, `${id}Role`, {
        roleName,
        assumedBy: new ServicePrincipal("codebuild.amazonaws.com"),
        description: `Uploads the web build of the ${stage.stageName} stage to Amplify Hosting`,
      });
      return new CodeBuildStep(id, {
        input: source,
        role,
        envFromCfnOutputs: {
          VITE_API_URL: stage.apiBaseUrl,
          VITE_USER_POOL_ID: stage.userPoolId,
          VITE_USER_POOL_CLIENT_ID: stage.userPoolClientId,
          AMPLIFY_APP_ID: stage.webAppId,
        },
        commands: [
          // The root packages give tsx and the Amplify client to the script.
          "npm ci",
          "npm --prefix web ci",
          "npm --prefix web run build",
          `python3 -c "import shutil; shutil.make_archive('${WEB_BUILD_DIRECTORY}', 'zip', '${WEB_BUILD_DIRECTORY}')"`,
          `npx tsx scripts/deploy-web.ts ${WEB_ARCHIVE}`,
        ],
      });
    };

    // The Playwright specs run the web application in a real browser. They
    // mock the API in the browser, so they need no deployed stage and run
    // beside ValidateDev. The AL2023 build image has no supported browser
    // setup; the Playwright image has the browsers and their system packages.
    // That image has no runtime selection: CodeBuild logs "Skipping install of
    // runtimes" for the nodejs entry of the shared build spec and goes on.
    // Playwright starts one worker for each two CPUs, and the specs run in
    // three browser engines and a phone profile. The default machine (2 vCPUs)
    // gives one worker; 8 vCPUs give four, for about the same cost per run.
    const webE2e = new CodeBuildStep("WebE2E", {
      input: source,
      buildEnvironment: {
        buildImage: LinuxBuildImage.fromDockerRegistry(playwrightImage()),
        computeType: ComputeType.LARGE,
      },
      env: { CI: "true" },
      commands: ["npm --prefix web ci", "npm --prefix web run test:e2e"],
    });

    // The Dev site changes only after the Dev API passed its validation and
    // the web application passed its browser specs.
    const deployWebDev = deployWeb("DeployWebDev", dev);
    deployWebDev.addStepDependency(validateDev);
    deployWebDev.addStepDependency(webE2e);
    pipeline.addStage(dev, { post: [validateDev, webE2e, deployWebDev] });

    const prod = new AppStage(this, "Prod", {
      stage: "prod",
      env,
      domain: SITE_DOMAINS.prod,
      webDeployRoleName: webDeployRoleNameOf("Prod"),
    });
    pipeline.addStage(prod, {
      pre: [new ManualApprovalStep("PromoteToProd")],
      post: [deployWeb("DeployWebProd", prod)],
    });

    // On-demand CodeBuild still defaults to an Amazon Linux 2 host (kernel
    // 4.x); LINUX_KERNEL_6 selects the recommended AL2023 host. The host OS is
    // independent of the container image above, and the L2 construct does not
    // expose the setting yet, so apply it as an L1 override on every project.
    pipeline.buildPipeline();
    for (const project of this.node
      .findAll()
      .filter((node): node is CfnProject => node instanceof CfnProject)) {
      project.addPropertyOverride("Environment.HostKernel", "LINUX_KERNEL_6");
    }
  }
}
