import type { StackProps } from "aws-cdk-lib";
import { Stack } from "aws-cdk-lib";
import {
  BuildSpec,
  CfnProject,
  LinuxBuildImage,
} from "aws-cdk-lib/aws-codebuild";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import {
  CodeBuildStep,
  CodePipeline,
  CodePipelineSource,
  ManualApprovalStep,
  ShellStep,
} from "aws-cdk-lib/pipelines";
import type { Construct } from "constructs";
import { AppStage } from "./app-stage";
import { ENVIRONMENT_TAG, SITE_DOMAINS } from "./stage-config";

// Schemathesis v3 CLI flags are used in ValidateDev. Schemathesis changed CLI
// flags between major versions; if this pin ever crosses a major version,
// re-check the flags against that version's documentation.
const SCHEMATHESIS_VERSION = "3.39.16";
const SCHEMATHESIS_MAX_EXAMPLES = 15;
// The route poll in ValidateDev: 30 tries, 3 seconds apart (about 90 seconds).
const ROUTE_POLL_ATTEMPTS = 30;
const ROUTE_POLL_INTERVAL_SECONDS = 3;

/**
 * Self-mutating CodePipeline: push to main -> Synth (npm ci, npm test, cdk
 * synth) -> Dev deploy -> ValidateDev -> manual approval -> Prod.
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
    // nothing deploys.
    const synth = new ShellStep("Synth", {
      input: source,
      commands: ["npm ci", "npm test", "npx cdk synth"],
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
        `for i in $(seq 1 ${ROUTE_POLL_ATTEMPTS}); do [ "$(curl -s -o /dev/null -w '%{http_code}' "\${API_URL}me/recipes")" = "401" ] && break; echo "waiting for route propagation ($i)"; sleep ${ROUTE_POLL_INTERVAL_SECONDS}; done`,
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

    pipeline.addStage(dev, { post: [validateDev] });
    const prod = new AppStage(this, "Prod", {
      stage: "prod",
      env,
      domain: SITE_DOMAINS.prod,
    });
    pipeline.addStage(prod, {
      pre: [new ManualApprovalStep("PromoteToProd")],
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
