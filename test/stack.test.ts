import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { AppStage } from "../lib/app-stage";

const TEST_ENV = { account: "111111111111", region: "us-east-1" };

// Bundling is skipped during assertions (the pipeline runs a real cdk synth
// right after npm test, which exercises bundling for real); this keeps the
// test suite fast without weakening coverage.
const NO_BUNDLING_CONTEXT = { "aws:cdk:bundling-stacks": [] };

const synthStage = (
  stage: "dev" | "prod",
): { template: Template; stackName: string } => {
  const app = new App({ context: NO_BUNDLING_CONTEXT });
  const appStage = new AppStage(app, stage === "dev" ? "Dev" : "Prod", {
    stage,
    env: TEST_ENV,
  });
  return {
    template: Template.fromStack(appStage.stack),
    stackName: appStage.stack.stackName,
  };
};

const dev = synthStage("dev");
const prod = synthStage("prod");

interface PolicyResource {
  Properties?: {
    Roles?: { Ref?: string }[];
    PolicyDocument?: { Statement?: PolicyStatementJson[] };
  };
}

interface PolicyStatementJson {
  Action: string | string[];
  Resource: unknown;
  Effect: string;
}

interface FunctionResource {
  DependsOn?: string[];
  Properties?: {
    Runtime?: string;
    Architectures?: string[];
    Role?: { "Fn::GetAtt"?: [string, string] };
    Environment?: { Variables?: Record<string, unknown> };
  };
}

// Functions are identified by their env-var fingerprint. The lambdalith
// carries the union (VECTOR_INDEX_NAME and LIST_INDEX_NAME), so single-purpose
// functions are pinned by what they carry AND what they lack.
const findFunctionRoleByEnvVars = (
  template: Template,
  has: string[],
  lacks: string[] = [],
): string => {
  const functions = template.findResources("AWS::Lambda::Function") as Record<
    string,
    FunctionResource
  >;
  const matches = Object.values(functions).filter((fn) => {
    const variables = fn.Properties?.Environment?.Variables ?? {};
    return (
      has.every((key) => key in variables) && lacks.every((key) => !(key in variables))
    );
  });
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly one function with env vars [${has.join(", ")}] minus [${lacks.join(", ")}], found ${matches.length}`,
    );
  }
  const role = matches[0]?.Properties?.Role?.["Fn::GetAtt"]?.[0];
  if (!role) throw new Error("Matched function has no role");
  return role;
};

const statementsForRole = (
  template: Template,
  roleLogicalId: string,
): PolicyStatementJson[] => {
  const policies = template.findResources("AWS::IAM::Policy") as Record<
    string,
    PolicyResource
  >;
  return Object.values(policies)
    .filter((policy) =>
      (policy.Properties?.Roles ?? []).some(
        (role) => role.Ref === roleLogicalId,
      ),
    )
    .flatMap((policy) => policy.Properties?.PolicyDocument?.Statement ?? []);
};

const actionsOf = (statements: PolicyStatementJson[]): string[] =>
  statements.flatMap((statement) =>
    Array.isArray(statement.Action) ? statement.Action : [statement.Action],
  );

describe("DynamoDB table", () => {
  it("uses on-demand capacity, required for vector indexes", () => {
    dev.template.hasResourceProperties("AWS::DynamoDB::Table", {
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: [{ AttributeName: "recipeId", KeyType: "HASH" }],
    });
  });

  it("is destroyable and unprotected in dev", () => {
    dev.template.hasResource("AWS::DynamoDB::Table", {
      DeletionPolicy: "Delete",
    });
  });

  it("is retained, deletion-protected, and PITR-enabled in prod", () => {
    prod.template.hasResource("AWS::DynamoDB::Table", {
      DeletionPolicy: "Retain",
      Properties: {
        DeletionProtectionEnabled: true,
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      },
    });
  });
});

describe("search function IAM policy", () => {
  const roleId = findFunctionRoleByEnvVars(
    dev.template,
    ["VECTOR_INDEX_NAME"],
    ["LIST_INDEX_NAME"],
  );
  const statements = statementsForRole(dev.template, roleId);
  const actions = actionsOf(statements);

  it("contains exactly dynamodb:SearchVectors for DynamoDB", () => {
    const dynamoActions = actions.filter((action) =>
      action.startsWith("dynamodb:"),
    );
    expect(dynamoActions).toEqual(["dynamodb:SearchVectors"]);
  });

  it("contains exactly bedrock:InvokeModel for Bedrock", () => {
    const bedrockActions = actions.filter((action) =>
      action.startsWith("bedrock:"),
    );
    expect(bedrockActions).toEqual(["bedrock:InvokeModel"]);
  });

  it("contains no wildcard or write/read DynamoDB grants", () => {
    expect(actions).not.toContain("dynamodb:*");
    expect(
      actions.some((action) =>
        /^dynamodb:(Put|Delete|Get|Update|Scan|Query|BatchWrite)/.test(action),
      ),
    ).toBe(false);
  });

  it("scopes SearchVectors to the table and its indexes", () => {
    const searchStatement = statements.find((statement) =>
      actionsOf([statement]).includes("dynamodb:SearchVectors"),
    );
    const resourceJson = JSON.stringify(searchStatement?.Resource);
    expect(resourceJson).toContain("/index/*");
    expect(resourceJson).toContain("Fn::GetAtt");
  });
});

describe("least privilege across all functions", () => {
  it("every dynamodb statement in the stack is scoped to the recipes table, never *", () => {
    const tableIds = Object.keys(
      dev.template.findResources("AWS::DynamoDB::Table"),
    );
    expect(tableIds).toHaveLength(1);
    const tableId = tableIds[0]!;

    const policies = dev.template.findResources("AWS::IAM::Policy") as Record<
      string,
      PolicyResource
    >;
    const dynamoStatements = Object.values(policies)
      .flatMap((policy) => policy.Properties?.PolicyDocument?.Statement ?? [])
      .filter((statement) =>
        actionsOf([statement]).some((action) => action.startsWith("dynamodb:")),
      );

    expect(dynamoStatements.length).toBeGreaterThanOrEqual(8);
    for (const statement of dynamoStatements) {
      const resourceJson = JSON.stringify(statement.Resource);
      expect(resourceJson).toContain(tableId);
      expect(resourceJson).not.toBe('"*"');
    }
  });

  it("read-path functions carry only their single table action", () => {
    for (const [envMarker, excluded, expected] of [
      ["VECTOR_INDEX_NAME", "LIST_INDEX_NAME", "dynamodb:SearchVectors"],
      ["LIST_INDEX_NAME", "VECTOR_INDEX_NAME", "dynamodb:Query"],
    ] as const) {
      const roleId = findFunctionRoleByEnvVars(dev.template, [envMarker], [excluded]);
      const dynamoActions = actionsOf(
        statementsForRole(dev.template, roleId),
      ).filter((action) => action.startsWith("dynamodb:"));
      expect(dynamoActions).toEqual([expected]);
    }
  });
});

describe("log retention", () => {
  it("every log group in dev keeps logs for two weeks", () => {
    const logGroups = dev.template.findResources(
      "AWS::Logs::LogGroup",
    ) as Record<string, { Properties?: { RetentionInDays?: number } }>;
    expect(Object.keys(logGroups).length).toBeGreaterThanOrEqual(8);
    for (const [id, logGroup] of Object.entries(logGroups)) {
      expect(
        logGroup.Properties?.RetentionInDays,
        `log group ${id} has no retention`,
      ).toBe(14);
    }
  });

  it("every log group in prod keeps logs for one month", () => {
    const logGroups = prod.template.findResources(
      "AWS::Logs::LogGroup",
    ) as Record<string, { Properties?: { RetentionInDays?: number } }>;
    for (const [id, logGroup] of Object.entries(logGroups)) {
      expect(
        logGroup.Properties?.RetentionInDays,
        `log group ${id} has no retention`,
      ).toBe(30);
    }
  });
});

interface TableResource {
  Properties?: {
    AttributeDefinitions?: { AttributeName: string; AttributeType: string }[];
    VectorIndexes?: { IndexName: string }[];
  };
}

const VECTOR_INDEX_NAME = "RecipeEmbeddingIndexV3";

describe("native vector index", () => {
  const tables = dev.template.findResources("AWS::DynamoDB::Table") as Record<
    string,
    TableResource
  >;
  const searchCapableFunctions = (): FunctionResource[] =>
    Object.values(
      dev.template.findResources("AWS::Lambda::Function") as Record<string, FunctionResource>,
    ).filter((fn) => "VECTOR_INDEX_NAME" in (fn.Properties?.Environment?.Variables ?? {}));

  it("keeps the table's logical id, so CloudFormation does not replace the table", () => {
    expect(Object.keys(tables)).toEqual(["RecipesTable058A1F33"]);
  });

  // Index configuration is immutable, and CloudFormation creates or deletes
  // one index per stack operation. Do not edit or rename this index in place.
  // README "Vector index immutability" gives the two-deployment procedure.
  it("declares the index on the table with its full immutable configuration", () => {
    dev.template.hasResourceProperties("AWS::DynamoDB::Table", {
      VectorIndexes: [
        {
          IndexName: VECTOR_INDEX_NAME,
          VectorAttribute: { AttributeName: "embedding" },
          Dimensions: 1024,
          DistanceFunction: "COSINE",
          Projection: { ProjectionType: "ALL" },
          SearchSchema: [
            { AttributeName: "cuisine", SearchSchemaElementType: "INLINE_FILTER" },
            { AttributeName: "prepTimeMinutes", SearchSchemaElementType: "INLINE_FILTER" },
            { AttributeName: "cookTimeMinutes", SearchSchemaElementType: "INLINE_FILTER" },
            { AttributeName: "servings", SearchSchemaElementType: "INLINE_FILTER" },
          ],
        },
      ],
    });
  });

  it("declares each search schema attribute once, next to the key attributes", () => {
    const definitions = Object.values(tables)[0]?.Properties?.AttributeDefinitions ?? [];
    const byName = (a: { AttributeName: string }, b: { AttributeName: string }): number =>
      a.AttributeName.localeCompare(b.AttributeName);
    expect([...definitions].sort(byName)).toEqual(
      [
        { AttributeName: "recipeId", AttributeType: "S" },
        { AttributeName: "entityType", AttributeType: "S" },
        { AttributeName: "name", AttributeType: "S" },
        { AttributeName: "cuisine", AttributeType: "S" },
        { AttributeName: "prepTimeMinutes", AttributeType: "N" },
        { AttributeName: "cookTimeMinutes", AttributeType: "N" },
        { AttributeName: "servings", AttributeType: "N" },
      ].sort(byName),
    );
  });

  it("points both search-capable functions at the index that the table declares", () => {
    const functions = searchCapableFunctions();
    expect(functions).toHaveLength(2);
    for (const fn of functions) {
      expect(fn.Properties?.Environment?.Variables?.VECTOR_INDEX_NAME).toBe(VECTOR_INDEX_NAME);
    }
  });

  it("has no custom resource that changes the table", () => {
    dev.template.resourceCountIs("Custom::DynamoDBVectorIndex", 0);
    const policies = dev.template.findResources("AWS::IAM::Policy") as Record<
      string,
      PolicyResource
    >;
    const actions = Object.values(policies)
      .flatMap((policy) => policy.Properties?.PolicyDocument?.Statement ?? [])
      .flatMap((statement) => statement.Action);
    expect(actions).not.toContain("dynamodb:UpdateTable");
  });

  it("gates the deployment on a readiness resource for the same table and index", () => {
    dev.template.resourceCountIs("Custom::VectorIndexReady", 1);
    dev.template.hasResourceProperties("Custom::VectorIndexReady", {
      TableName: { Ref: "RecipesTable058A1F33" },
      IndexName: VECTOR_INDEX_NAME,
    });
  });

  it("makes both search-capable functions wait for the readiness resource", () => {
    const [readinessId] = Object.keys(dev.template.findResources("Custom::VectorIndexReady"));
    expect(readinessId).toBeDefined();
    for (const fn of searchCapableFunctions()) {
      expect(fn.DependsOn).toContain(readinessId);
    }
  });

  it("lets the readiness check only describe the table", () => {
    const policies = dev.template.findResources("AWS::IAM::Policy") as Record<
      string,
      PolicyResource
    >;
    const dynamoActions = Object.entries(policies)
      .filter(([logicalId]) => logicalId.startsWith("RecipeVectorIndex"))
      .flatMap(([, policy]) => policy.Properties?.PolicyDocument?.Statement ?? [])
      .flatMap((statement) => statement.Action)
      .filter((action) => action.startsWith("dynamodb:"));
    expect(dynamoActions).toEqual(["dynamodb:DescribeTable"]);
  });
});

describe("API", () => {
  const apis = dev.template.findResources("AWS::ApiGateway::RestApi") as Record<
    string,
    { Properties?: { Body?: Record<string, unknown> } }
  >;
  const api = Object.values(apis)[0];
  const body = api?.Properties?.Body;

  it("has no unresolved placeholders in the synthesized definition", () => {
    const bodyJson = JSON.stringify(body);
    for (const placeholder of [
      "${CreateRecipeFunctionArn}",
      "${GetRecipeFunctionArn}",
      "${UpdateRecipeFunctionArn}",
      "${DeleteRecipeFunctionArn}",
      "${SearchRecipesFunctionArn}",
      "${ListRecipesFunctionArn}",
      "${Region}",
      "${Partition}",
    ]) {
      expect(bodyJson).not.toContain(placeholder);
    }
  });

  it("declares the x-api-key security scheme and applies it to every operation", () => {
    const components = body?.components as
      | { securitySchemes?: Record<string, { name?: string }> }
      | undefined;
    expect(components?.securitySchemes?.ApiKeyAuth?.name).toBe("x-api-key");

    const paths = body?.paths as Record<
      string,
      Record<string, { security?: unknown[] }>
    >;
    const operations = Object.values(paths).flatMap((path) =>
      Object.entries(path)
        .filter(([method]) => ["get", "post", "put", "delete"].includes(method))
        .map(([, operation]) => operation),
    );
    expect(operations.length).toBe(6);
    for (const operation of operations) {
      expect(operation.security).toEqual([{ ApiKeyAuth: [] }]);
    }
  });

  it("throttles the deployed stage at 20 rps with burst 40", () => {
    dev.template.hasResourceProperties("AWS::ApiGateway::Stage", {
      StageName: "prod",
      MethodSettings: Match.arrayWith([
        Match.objectLike({
          HttpMethod: "*",
          ResourcePath: "/*",
          ThrottlingRateLimit: 20,
          ThrottlingBurstLimit: 40,
        }),
      ]),
    });
  });

  it("has an API key attached to a throttled and quota-bound usage plan", () => {
    dev.template.resourceCountIs("AWS::ApiGateway::ApiKey", 1);
    dev.template.hasResourceProperties("AWS::ApiGateway::UsagePlan", {
      Throttle: { RateLimit: 10, BurstLimit: 20 },
      Quota: { Limit: 10000, Period: "DAY" },
    });
    dev.template.resourceCountIs("AWS::ApiGateway::UsagePlanKey", 1);
  });

  it("grants apigateway invoke permission on all six functions", () => {
    const permissions = dev.template.findResources(
      "AWS::Lambda::Permission",
    ) as Record<string, { Properties?: { Principal?: string } }>;
    const apiPermissions = Object.values(permissions).filter(
      (permission) =>
        permission.Properties?.Principal === "apigateway.amazonaws.com",
    );
    expect(apiPermissions).toHaveLength(6);
  });
});

describe("list GSI and list function", () => {
  it("defines the sparse name-ordered list index without projecting embeddings", () => {
    dev.template.hasResourceProperties("AWS::DynamoDB::Table", {
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({
          IndexName: "RecipeListIndex",
          KeySchema: [
            { AttributeName: "entityType", KeyType: "HASH" },
            { AttributeName: "name", KeyType: "RANGE" },
          ],
          Projection: Match.objectLike({
            ProjectionType: "INCLUDE",
            NonKeyAttributes: Match.arrayWith(["cuisine", "ingredients", "steps"]),
          }),
        }),
      ]),
    });
    // The vector index names `embedding` on the same table resource, so this
    // check reads the secondary indexes only.
    const tables = dev.template.findResources("AWS::DynamoDB::Table") as Record<
      string,
      { Properties?: { GlobalSecondaryIndexes?: unknown[] } }
    >;
    const secondaryIndexes = Object.values(tables).flatMap(
      (table) => table.Properties?.GlobalSecondaryIndexes ?? [],
    );
    expect(secondaryIndexes).toHaveLength(1);
    expect(JSON.stringify(secondaryIndexes)).not.toContain('"embedding"');
  });

  it("grants the list function exactly dynamodb:Query on the list index", () => {
    const roleId = findFunctionRoleByEnvVars(
      dev.template,
      ["LIST_INDEX_NAME"],
      ["VECTOR_INDEX_NAME"],
    );
    const statements = statementsForRole(dev.template, roleId);
    const dynamoActions = actionsOf(statements).filter((action) =>
      action.startsWith("dynamodb:"),
    );
    expect(dynamoActions).toEqual(["dynamodb:Query"]);

    const queryStatement = statements.find((statement) =>
      actionsOf([statement]).includes("dynamodb:Query"),
    );
    expect(JSON.stringify(queryStatement?.Resource)).toContain("/index/RecipeListIndex");
  });
});

describe("lambda runtime settings", () => {
  it("runs the search function on Node 24 arm64", () => {
    dev.template.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs24.x",
      Architectures: ["arm64"],
      Environment: {
        Variables: Match.objectLike({
          VECTOR_INDEX_NAME,
          SIMILARITY_THRESHOLD: "0.15",
        }),
      },
    });
  });
});

describe("stage naming", () => {
  it("produces the documented stack names", () => {
    expect(dev.stackName).toBe("Dev-Recipecatalog");
    expect(prod.stackName).toBe("Prod-Recipecatalog");

    const app = new App({ context: NO_BUNDLING_CONTEXT });
    const sandbox = new AppStage(app, "Sandbox-ci", {
      stage: "dev",
      env: TEST_ENV,
    });
    expect(sandbox.stack.stackName).toBe("Sandbox-ci-Recipecatalog");
  });
});

describe("stack outputs", () => {
  it("exposes the API URL and the API key id (never the value)", () => {
    dev.template.hasOutput("ApiUrl", {});
    dev.template.hasOutput("ApiKeyId", {});
  });

  it("exposes the GraphQL endpoint and api id", () => {
    dev.template.hasOutput("GraphqlUrl", {});
    dev.template.hasOutput("GraphqlApiId", {});
  });
});

describe("GraphQL API (AppSync lambdalith)", () => {
  it("defines an API-key-authorized GraphQL API with an attached schema", () => {
    dev.template.hasResourceProperties("AWS::AppSync::GraphQLApi", {
      AuthenticationType: "API_KEY",
    });
    dev.template.resourceCountIs("AWS::AppSync::GraphQLSchema", 1);
    dev.template.resourceCountIs("AWS::AppSync::ApiKey", 1);
  });

  it("updates the GraphQL schema only after the lambdalith", () => {
    const functions = dev.template.findResources("AWS::Lambda::Function") as Record<
      string,
      FunctionResource
    >;
    const lambdalithIds = Object.entries(functions)
      .filter(([, fn]) => {
        const variables = fn.Properties?.Environment?.Variables ?? {};
        return "VECTOR_INDEX_NAME" in variables && "LIST_INDEX_NAME" in variables;
      })
      .map(([logicalId]) => logicalId);
    const schemas = Object.values(
      dev.template.findResources("AWS::AppSync::GraphQLSchema") as Record<
        string,
        { DependsOn?: string[] }
      >,
    );

    expect(lambdalithIds).toHaveLength(1);
    expect(schemas).toHaveLength(1);
    expect(schemas[0]?.DependsOn).toContain(lambdalithIds[0]);
  });

  it("routes all six fields through APPSYNC_JS resolvers on one data source", () => {
    dev.template.resourceCountIs("AWS::AppSync::DataSource", 1);
    const resolvers = dev.template.findResources("AWS::AppSync::Resolver") as Record<
      string,
      { Properties?: { TypeName?: string; FieldName?: string; Runtime?: { Name?: string } } }
    >;
    const fields = Object.values(resolvers).map(
      (resolver) => `${resolver.Properties?.TypeName}.${resolver.Properties?.FieldName}`,
    );
    expect(fields.sort()).toEqual([
      "Mutation.createRecipe",
      "Mutation.deleteRecipe",
      "Mutation.updateRecipe",
      "Query.getRecipe",
      "Query.listRecipes",
      "Query.searchRecipes",
    ]);
    for (const resolver of Object.values(resolvers)) {
      expect(resolver.Properties?.Runtime?.Name).toBe("APPSYNC_JS");
    }
  });

  it("grants the lambdalith exactly the union of the six cores' actions", () => {
    const roleId = findFunctionRoleByEnvVars(dev.template, [
      "VECTOR_INDEX_NAME",
      "LIST_INDEX_NAME",
    ]);
    const actions = actionsOf(statementsForRole(dev.template, roleId));
    const dynamoActions = actions.filter((action) => action.startsWith("dynamodb:")).sort();
    expect(dynamoActions).toEqual([
      "dynamodb:DeleteItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:SearchVectors",
    ]);
    expect(actions.filter((action) => action.startsWith("bedrock:"))).toEqual([
      "bedrock:InvokeModel",
    ]);
    expect(actions).not.toContain("dynamodb:*");
  });
});
