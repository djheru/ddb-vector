import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { AppStage } from "../lib/app-stage";
import { PipelineStack } from "../lib/pipeline-stack";

const TEST_ENV = { account: "111111111111", region: "us-east-1" };

const app = new App({
  context: {
    codestarConnectionArn:
      "arn:aws:codeconnections:us-east-1:111111111111:connection/00000000-0000-0000-0000-000000000000",
    repository: "example-org/recipe-catalog-cdk",
    // Skip asset bundling; the pipeline's own cdk synth exercises it for real.
    "aws:cdk:bundling-stacks": [],
  },
});
const stack = new PipelineStack(app, "RecipecatalogPipeline", {
  env: TEST_ENV,
});
const template = Template.fromStack(stack);

interface PipelineAction {
  Name?: string;
  RunOrder?: number;
  ActionTypeId?: { Category?: string };
  Configuration?: { EnvironmentVariables?: string };
}

interface PipelineResource {
  Properties?: {
    Name?: string;
    Stages?: {
      Name?: string;
      Actions?: PipelineAction[];
    }[];
  };
}

interface PolicyStatementJson {
  Action?: string | string[];
  Resource?: unknown;
  Condition?: Record<string, Record<string, unknown>>;
}

/** Every statement of every inline policy in the pipeline stack. */
const allStatements = (): PolicyStatementJson[] =>
  Object.values(
    template.findResources("AWS::IAM::Policy") as Record<
      string,
      { Properties?: { PolicyDocument?: { Statement?: PolicyStatementJson[] } } }
    >,
  ).flatMap((policy) => policy.Properties?.PolicyDocument?.Statement ?? []);

const actionsOf = (statement: PolicyStatementJson): string[] =>
  Array.isArray(statement.Action) ? statement.Action : [statement.Action ?? ""];

/** The build commands of the ValidateDev project, as the shell receives them. */
const validateDevCommands = (): string[] => {
  const projects = template.findResources("AWS::CodeBuild::Project") as Record<
    string,
    { Properties?: { Source?: { BuildSpec?: unknown } } }
  >;
  const commandLists = Object.values(projects).map((project) => {
    const spec = project.Properties?.Source?.BuildSpec;
    if (typeof spec !== "string") return [];
    const parsed = JSON.parse(spec) as { phases?: { build?: { commands?: string[] } } };
    return parsed.phases?.build?.commands ?? [];
  });
  const commands = commandLists.find((list) =>
    list.some((command) => command.includes("scripts/smoke.ts")),
  );
  if (!commands) throw new Error("No project runs the smoke script");
  return commands;
};

/** The build commands of every project that runs a command with `marker`. */
const commandListsWith = (marker: string): string[][] => {
  const projects = template.findResources("AWS::CodeBuild::Project") as Record<
    string,
    { Properties?: { Source?: { BuildSpec?: unknown } } }
  >;
  return Object.values(projects)
    .map((project) => {
      const spec = project.Properties?.Source?.BuildSpec;
      if (typeof spec !== "string") return [];
      const parsed = JSON.parse(spec) as { phases?: { build?: { commands?: string[] } } };
      return parsed.phases?.build?.commands ?? [];
    })
    .filter((list) => list.some((command) => command.includes(marker)));
};

/** The actions of one pipeline stage, by name. */
const actionsOfStage = (stageName: string): Map<string, PipelineAction> => {
  const stage = (pipelineResource().Properties?.Stages ?? []).find(
    (candidate) => candidate.Name === stageName,
  );
  return new Map((stage?.Actions ?? []).map((action) => [action.Name ?? "", action]));
};

/** The variables that the pipeline passes to an action, by name. */
const variablesOf = (action: PipelineAction | undefined): Record<string, string> => {
  const variables = JSON.parse(action?.Configuration?.EnvironmentVariables ?? "[]") as {
    name: string;
    value: string;
  }[];
  return Object.fromEntries(variables.map((variable) => [variable.name, variable.value]));
};

const stageOf = (name: string): AppStage => {
  const stage = stack.node.tryFindChild(name);
  if (!(stage instanceof AppStage)) throw new Error(`The pipeline has no ${name} stage`);
  return stage;
};

const pipelineResource = (): PipelineResource => {
  const pipelines = template.findResources(
    "AWS::CodePipeline::Pipeline",
  ) as Record<string, PipelineResource>;
  const resource = Object.values(pipelines)[0];
  if (!resource) throw new Error("No pipeline in template");
  return resource;
};

describe("pipeline stack", () => {
  it("creates the Recipecatalog pipeline", () => {
    expect(pipelineResource().Properties?.Name).toBe("Recipecatalog");
  });

  it("orders stages Source, Build, UpdatePipeline, then Dev before Prod", () => {
    const stageNames = (pipelineResource().Properties?.Stages ?? []).map(
      (stage) => stage.Name,
    );
    expect(stageNames).toContain("Dev");
    expect(stageNames).toContain("Prod");
    expect(stageNames.indexOf("UpdatePipeline")).toBeLessThan(
      stageNames.indexOf("Dev"),
    );
    expect(stageNames.indexOf("Dev")).toBeLessThan(stageNames.indexOf("Prod"));
  });

  it("gates Prod behind the PromoteToProd manual approval", () => {
    const prodStage = (pipelineResource().Properties?.Stages ?? []).find(
      (stage) => stage.Name === "Prod",
    );
    const approval = (prodStage?.Actions ?? []).find(
      (action) => action.ActionTypeId?.Category === "Approval",
    );
    expect(approval?.Name).toBe("PromoteToProd");
  });

  it("runs ValidateDev with the pinned Schemathesis version and the smoke script", () => {
    const projects = JSON.stringify(
      template.findResources("AWS::CodeBuild::Project"),
    );
    expect(projects).toContain("schemathesis==3.39.16");
    expect(projects).toContain("--exclude-checks ignored_auth");
    expect(projects).toContain("scripts/smoke.ts");
  });

  it("runs the smoke script and Schemathesis as two short-lived test users", () => {
    const projects = JSON.stringify(
      template.findResources("AWS::CodeBuild::Project"),
    );
    // The wrapper creates the users, runs the commands, and deletes the users
    // even when a command fails.
    expect(projects).toContain("scripts/with-test-users.ts");
    // Single quotes: the wrapper's shell expands the token, not the build log.
    expect(projects).toContain("Authorization: $ID_TOKEN");
  });

  it("reads no REST API key: the REST API has none", () => {
    const projects = JSON.stringify(
      template.findResources("AWS::CodeBuild::Project"),
    );
    expect(projects).not.toContain("get-api-key");
    expect(projects).not.toContain("x-api-key: $API_KEY");
    const actions = allStatements().flatMap(actionsOf);
    expect(actions).not.toContain("apigateway:GET");
  });

  it("waits on the newest protected route, which answers 401 with no token", () => {
    const poll = validateDevCommands().find((command) => command.includes("route propagation"));
    expect(poll).toContain('"${API_URL}me/recipes"');
    expect(poll).toContain('= "401" ]');
  });

  it("goes on only after 8 consecutive answers from the new deployment", () => {
    // One 401 proves one API Gateway node. A node that still serves the old
    // deployment answers something else, and the count starts again.
    const poll = validateDevCommands().find((command) => command.includes("route propagation"));
    expect(poll).toMatch(/^ok=0; for i in /);
    expect(poll).toContain("then ok=$((ok + 1)); else ok=0;");
    expect(poll).toContain('[ "$ok" -ge 8 ] && break');
  });

  it("bounds the route wait: 90 tries, 2 seconds apart", () => {
    // The poll cannot hold the pipeline when the API is broken.
    const poll = validateDevCommands().find((command) => command.includes("route propagation"));
    expect(poll).toContain("seq 1 90");
    expect(poll).toContain("sleep 2; done");
  });

  it("passes the Schemathesis command to the wrapper in single quotes", () => {
    const wrapped = validateDevCommands().find((command) =>
      command.includes("scripts/with-test-users.ts"),
    );
    expect(wrapped).toMatch(
      /^npx tsx scripts\/with-test-users\.ts 'npx tsx scripts\/smoke\.ts' 'schemathesis run .* openapi\/openapi\.yaml'$/,
    );
    // A single quote inside the command would end the quoting early.
    expect(wrapped?.split("'")).toHaveLength(5);
    expect(wrapped).toContain('--base-url "$API_URL" -H "Authorization: $ID_TOKEN"');
  });

  it("lets ValidateDev manage test users only in the user pool with the Dev tag", () => {
    const statements = allStatements().filter((statement) =>
      actionsOf(statement).some((action) => action.startsWith("cognito-idp:")),
    );
    expect(statements).toHaveLength(1);
    const [statement] = statements;
    expect(actionsOf(statement!).sort()).toEqual([
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminDeleteUser",
      "cognito-idp:AdminInitiateAuth",
      "cognito-idp:AdminSetUserPassword",
    ]);
    expect(JSON.stringify(statement!.Resource)).toContain(":userpool/*");
    expect(statement!.Condition).toEqual({
      StringEquals: { "aws:ResourceTag/recipecatalog:environment": "Dev" },
    });
  });

  it("gives Dev and Prod their own site domains", () => {
    Template.fromStack(stageOf("Dev").stack).hasResourceProperties(
      "AWS::ApiGateway::DomainName",
      { DomainName: "api.recipes-dev.philipdamra.dev" },
    );
    Template.fromStack(stageOf("Prod").stack).hasResourceProperties(
      "AWS::ApiGateway::DomainName",
      { DomainName: "api.recipes.philipdamra.dev" },
    );
    Template.fromStack(stageOf("Dev").webStack).hasResourceProperties("AWS::Amplify::Domain", {
      DomainName: "recipes-dev.philipdamra.dev",
    });
    Template.fromStack(stageOf("Prod").webStack).hasResourceProperties("AWS::Amplify::Domain", {
      DomainName: "recipes.philipdamra.dev",
    });
  });

  it("tests and builds the web application before synthesis", () => {
    // A failing web test, a type error, or a contract that the web client no
    // longer matches stops the pipeline before anything deploys. The build
    // generates the API types from openapi.yaml and then checks the types.
    const [commands] = commandListsWith("npx cdk synth");
    expect(commands).toEqual([
      "npm ci",
      "npm test",
      "npm --prefix web ci",
      "npm --prefix web test",
      "npm --prefix web run build",
      "npx cdk synth",
    ]);
  });

  it("runs the Playwright specs in the Playwright image of the locked version", () => {
    // The browsers in the image must match the installed Playwright version
    // exactly, so the image tag comes from the lock file.
    const lock = JSON.parse(
      readFileSync(fileURLToPath(new URL("../web/package-lock.json", import.meta.url)), "utf8"),
    ) as { packages: Record<string, { version?: string }> };
    const version = lock.packages["node_modules/@playwright/test"]?.version;
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);

    const projects = Object.values(
      template.findResources("AWS::CodeBuild::Project") as Record<
        string,
        {
          Properties?: {
            Source?: { BuildSpec?: string };
            Environment?: {
              Image?: string;
              ComputeType?: string;
              EnvironmentVariables?: { Name?: string; Value?: string }[];
            };
          };
        }
      >,
    ).filter((project) => project.Properties?.Source?.BuildSpec?.includes("test:e2e"));
    expect(projects).toHaveLength(1);
    const environment = projects[0]?.Properties?.Environment;
    expect(environment?.Image).toBe(`mcr.microsoft.com/playwright:v${version}-noble`);
    // Playwright starts one worker for each two CPUs. The specs run in three
    // browser engines (about 400 tests), and the default machine (2 vCPUs)
    // gives them one worker. 8 vCPUs give four workers.
    expect(environment?.ComputeType).toBe("BUILD_GENERAL1_LARGE");
    // CI makes the Playwright configuration start its own server and retry.
    expect(environment?.EnvironmentVariables).toContainEqual(
      expect.objectContaining({ Name: "CI", Value: "true" }),
    );
    expect(commandListsWith("test:e2e")).toEqual([
      ["npm --prefix web ci", "npm --prefix web run test:e2e"],
    ]);
  });

  it("runs the Playwright specs beside ValidateDev and deploys the Dev site only after both", () => {
    const actions = actionsOfStage("Dev");
    const validate = actions.get("ValidateDev")?.RunOrder;
    const e2e = actions.get("WebE2E")?.RunOrder;
    const deployWeb = actions.get("DeployWebDev")?.RunOrder;
    expect(e2e).toBe(validate);
    expect(deployWeb).toBeGreaterThan(e2e!);
  });

  it("deploys the Dev site after ValidateDev passed", () => {
    const actions = actionsOfStage("Dev");
    const validate = actions.get("ValidateDev")?.RunOrder;
    const deployWeb = actions.get("DeployWebDev")?.RunOrder;
    expect(validate).toBeDefined();
    expect(deployWeb).toBeGreaterThan(validate!);
  });

  it("deploys the Prod site after the Prod stacks, behind the approval", () => {
    const actions = actionsOfStage("Prod");
    const deployWeb = actions.get("DeployWebProd")?.RunOrder;
    expect(deployWeb).toBeGreaterThan(actions.get("Recipecatalog.Deploy")!.RunOrder!);
    expect(deployWeb).toBeGreaterThan(actions.get("RecipecatalogWeb.Deploy")!.RunOrder!);
    expect(deployWeb).toBeGreaterThan(actions.get("PromoteToProd")!.RunOrder!);
  });

  it.each([
    ["Dev", "DeployWebDev"],
    ["Prod", "DeployWebProd"],
  ])("builds the %s site with the outputs of its own stage (%s)", (stageName, actionName) => {
    const variables = variablesOf(actionsOfStage(stageName).get(actionName));
    expect(Object.keys(variables).sort()).toEqual([
      "AMPLIFY_APP_ID",
      "VITE_API_URL",
      "VITE_USER_POOL_CLIENT_ID",
      "VITE_USER_POOL_ID",
    ]);
    // The site of a stage talks to the API and the user pool of that stage.
    expect(variables.VITE_API_URL).toMatch(new RegExp(`^#\\{\\w*${stageName}Recipecatalog\\w*\\.ApiBaseUrl\\}$`));
    expect(variables.VITE_USER_POOL_ID).toMatch(new RegExp(`${stageName}Recipecatalog\\w*\\.UserPoolId\\}$`));
    expect(variables.VITE_USER_POOL_CLIENT_ID).toMatch(
      new RegExp(`${stageName}Recipecatalog\\w*\\.UserPoolClientId\\}$`),
    );
    expect(variables.AMPLIFY_APP_ID).toMatch(
      new RegExp(`${stageName}RecipecatalogWeb\\w*\\.WebAppId\\}$`),
    );
  });

  it("builds the site, puts its files at the top level of a zip archive, and uploads it", () => {
    const lists = commandListsWith("scripts/deploy-web.ts");
    // One project for Dev and one for Prod, with the same commands.
    expect(lists).toHaveLength(2);
    for (const commands of lists) {
      expect(commands).toEqual([
        "npm ci",
        "npm --prefix web ci",
        "npm --prefix web run build",
        `python3 -c "import shutil; shutil.make_archive('web/dist', 'zip', 'web/dist')"`,
        "npx tsx scripts/deploy-web.ts web/dist.zip",
      ]);
    }
  });

  it.each([
    ["Dev", "DeployWebDev"],
    ["Prod", "DeployWebProd"],
  ])("runs the %s web deploy step as a role with a fixed name (%s)", (stageName, marker) => {
    // The pipeline stack deploys before the stage stacks, so it cannot name the
    // Amplify app of a stage. The role has a fixed name instead, and the web
    // stack of the stage gives the role its permissions on its own app.
    const roleName = `Recipecatalog-WebDeploy-${stageName}`;
    const roles = template.findResources("AWS::IAM::Role", {
      Properties: { RoleName: roleName },
    }) as Record<string, { Properties?: { AssumeRolePolicyDocument?: unknown } }>;
    const [roleId, ...others] = Object.keys(roles);
    expect(others).toHaveLength(0);
    expect(JSON.stringify(roles[roleId ?? ""]?.Properties?.AssumeRolePolicyDocument)).toContain(
      "codebuild.amazonaws.com",
    );

    const projects = template.findResources("AWS::CodeBuild::Project", {
      Properties: { ServiceRole: { "Fn::GetAtt": [roleId, "Arn"] } },
    }) as Record<string, { Properties?: { Description?: string } }>;
    const descriptions = Object.values(projects).map((project) => project.Properties?.Description ?? "");
    expect(descriptions).toHaveLength(1);
    expect(descriptions[0]).toContain(marker);
  });

  it.each(["Dev", "Prod"])("gives the %s web stack the name of its deploy role", (stageName) => {
    Template.fromStack(stageOf(stageName).webStack).hasResourceProperties("AWS::IAM::Policy", {
      Roles: [`Recipecatalog-WebDeploy-${stageName}`],
    });
  });

  it("holds no Amplify permission in the pipeline stack: the web stack of each stage grants it", () => {
    const amplifyActions = allStatements()
      .flatMap(actionsOf)
      .filter((action) => action.startsWith("amplify:"));
    expect(amplifyActions).toEqual([]);
  });

  it("selects the Node 24 runtime in every CodeBuild project", () => {
    const projects = template.findResources("AWS::CodeBuild::Project") as Record<
      string,
      { Properties?: { Source?: { BuildSpec?: unknown } } }
    >;
    const entries = Object.entries(projects);
    expect(entries.length).toBeGreaterThanOrEqual(3);
    for (const [id, project] of entries) {
      const spec = JSON.stringify(project.Properties?.Source?.BuildSpec ?? "");
      // The AL2023 image defaults to Node 18 without this selection, which is
      // too old for the repo's toolchain.
      expect(spec, `project ${id} does not select nodejs 24`).toContain(
        "runtime-versions",
      );
      expect(spec, `project ${id} does not select nodejs 24`).toMatch(
        /nodejs\\?": 24/,
      );
    }
  });

  it("runs every CodeBuild project on the AL2023 host kernel", () => {
    const projects = template.findResources("AWS::CodeBuild::Project") as Record<
      string,
      { Properties?: { Environment?: { HostKernel?: string } } }
    >;
    for (const [id, project] of Object.entries(projects)) {
      expect(
        project.Properties?.Environment?.HostKernel,
        `project ${id} is not on the AL2023 host kernel`,
      ).toBe("LINUX_KERNEL_6");
    }
  });

  it("uses no cross-account KMS keys", () => {
    template.resourceCountIs("AWS::KMS::Key", 0);
  });
});
