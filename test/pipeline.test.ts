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

interface PipelineResource {
  Properties?: {
    Name?: string;
    Stages?: {
      Name?: string;
      Actions?: { Name?: string; ActionTypeId?: { Category?: string } }[];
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

  it("waits for the routes on the newest protected route, which answers 401 with no token", () => {
    const poll = validateDevCommands().find((command) => command.includes("route propagation"));
    expect(poll).toContain('"${API_URL}me/recipes"');
    expect(poll).toContain('= "401" ] && break');
    // The poll is bounded: it cannot hold the pipeline when the API is broken.
    expect(poll).toContain("seq 1 30");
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
