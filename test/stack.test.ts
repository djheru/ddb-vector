import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";
import { AppStage } from "../lib/app-stage";
import { SITE_DOMAINS } from "../lib/stage-config";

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
    domain: SITE_DOMAINS[stage],
  });
  return {
    template: Template.fromStack(appStage.stack),
    stackName: appStage.stack.stackName,
  };
};

const dev = synthStage("dev");
const prod = synthStage("prod");

/** A personal sandbox stage: the dev settings with no custom domain. */
const sandbox = ((): { template: Template; stackName: string } => {
  const app = new App({ context: NO_BUNDLING_CONTEXT });
  const appStage = new AppStage(app, "Sandbox-ci", { stage: "dev", env: TEST_ENV });
  return { template: Template.fromStack(appStage.stack), stackName: appStage.stack.stackName };
})();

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

const RECIPES_TABLE_ID = "RecipesTable058A1F33";

/** Finds the one Lambda function that the construct with this id created. */
const functionByConstructId = (
  template: Template,
  constructId: string,
): { logicalId: string; fn: FunctionResource } => {
  const functions = template.findResources("AWS::Lambda::Function") as Record<
    string,
    FunctionResource
  >;
  const pattern = new RegExp(`^${constructId}[0-9A-F]{8}$`);
  const matches = Object.entries(functions).filter(([logicalId]) => pattern.test(logicalId));
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one function for ${constructId}, found ${matches.length}`);
  }
  const [logicalId, fn] = matches[0]!;
  return { logicalId, fn };
};

const roleOf = (template: Template, constructId: string): string => {
  const role = functionByConstructId(template, constructId).fn.Properties?.Role?.["Fn::GetAtt"]?.[0];
  if (!role) throw new Error(`${constructId} has no role`);
  return role;
};

const communityTableId = (template: Template): string => {
  const ids = Object.keys(template.findResources("AWS::DynamoDB::Table")).filter(
    (id) => id !== RECIPES_TABLE_ID,
  );
  if (ids.length !== 1) throw new Error(`Expected one community table, found ${ids.length}`);
  return ids[0]!;
};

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
        KeySchema: [{ AttributeName: "recipeId", KeyType: "HASH" }],
        DeletionProtectionEnabled: true,
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      },
    });
  });
});

describe("community table", () => {
  const keySchema = [
    { AttributeName: "pk", KeyType: "HASH" },
    { AttributeName: "sk", KeyType: "RANGE" },
  ];

  it("is a second on-demand table with a pk/sk key and no secondary index", () => {
    dev.template.resourceCountIs("AWS::DynamoDB::Table", 2);
    dev.template.hasResourceProperties("AWS::DynamoDB::Table", {
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: keySchema,
      GlobalSecondaryIndexes: Match.absent(),
    });
  });

  it("is retained, deletion-protected, and PITR-enabled in prod", () => {
    prod.template.hasResource("AWS::DynamoDB::Table", {
      DeletionPolicy: "Retain",
      Properties: {
        KeySchema: keySchema,
        DeletionProtectionEnabled: true,
        PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      },
    });
  });
});

describe("search function IAM policy", () => {
  const roleId = roleOf(dev.template, "SearchRecipesFunction");
  const statements = statementsForRole(dev.template, roleId);
  const actions = actionsOf(statements);

  it("is the function that the env-var fingerprint also identifies", () => {
    expect(
      findFunctionRoleByEnvVars(dev.template, ["VECTOR_INDEX_NAME"], ["LIST_INDEX_NAME"]),
    ).toBe(roleId);
  });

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

// The exact action set of every function role. A new action in the stack
// fails this table until it is added here on purpose.
const EXPECTED_ACTIONS: Record<string, string[]> = {
  CreateRecipeFunction: ["bedrock:InvokeModel", "dynamodb:PutItem"],
  GetRecipeFunction: ["dynamodb:GetItem"],
  UpdateRecipeFunction: ["bedrock:InvokeModel", "dynamodb:UpdateItem", "s3:DeleteObject"],
  DeleteRecipeFunction: [
    "dynamodb:BatchWriteItem",
    "dynamodb:DeleteItem",
    "dynamodb:Query",
    "s3:DeleteObject",
  ],
  SearchRecipesFunction: ["bedrock:InvokeModel", "dynamodb:SearchVectors"],
  ListRecipesFunction: ["dynamodb:BatchGetItem", "dynamodb:Query"],
  ListCuisinesFunction: ["dynamodb:Query"],
  ListCommentsFunction: ["dynamodb:Query"],
  CreateCommentFunction: ["dynamodb:ConditionCheckItem", "dynamodb:PutItem"],
  DeleteCommentFunction: ["dynamodb:DeleteItem"],
  GetRatingFunction: ["dynamodb:GetItem"],
  PutRatingFunction: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"],
  CreateUploadFunction: ["s3:PutObject"],
  ListMyRecipesFunction: ["dynamodb:BatchGetItem", "dynamodb:Query"],
  AppSyncResolverFunction: [
    "bedrock:InvokeModel",
    "dynamodb:BatchGetItem",
    "dynamodb:BatchWriteItem",
    "dynamodb:DeleteItem",
    "dynamodb:GetItem",
    "dynamodb:PutItem",
    "dynamodb:Query",
    "dynamodb:SearchVectors",
    "dynamodb:UpdateItem",
    "s3:DeleteObject",
  ],
};

/** The table logical ids that the statements granting `action` to the role name. */
const tablesFor = (constructId: string, action: string): string[] => {
  const community = communityTableId(dev.template);
  const json = JSON.stringify(
    statementsForRole(dev.template, roleOf(dev.template, constructId))
      .filter((statement) => actionsOf([statement]).includes(action))
      .map((statement) => statement.Resource),
  );
  return [
    ...(json.includes(RECIPES_TABLE_ID) ? ["recipes"] : []),
    ...(json.includes(community) ? ["community"] : []),
  ];
};

describe("least privilege across all functions", () => {
  it("gives every function exactly its expected actions", () => {
    for (const [constructId, expected] of Object.entries(EXPECTED_ACTIONS)) {
      const actions = actionsOf(statementsForRole(dev.template, roleOf(dev.template, constructId)));
      expect([...new Set(actions)].sort(), constructId).toEqual(expected);
    }
  });

  it("covers every application function in the stack", () => {
    const functions = Object.entries(
      dev.template.findResources("AWS::Lambda::Function") as Record<string, FunctionResource>,
    ).filter(([, fn]) => fn.Properties?.Runtime === "nodejs24.x" && "TABLE_NAME" in (fn.Properties?.Environment?.Variables ?? {}) || false);
    // Every function that reads or writes the recipes table is in the table above.
    for (const [logicalId] of functions) {
      const known = Object.keys(EXPECTED_ACTIONS).some((id) =>
        new RegExp(`^${id}[0-9A-F]{8}$`).test(logicalId),
      );
      expect(known, `${logicalId} has no entry in EXPECTED_ACTIONS`).toBe(true);
    }
  });

  it("never grants a wildcard action or a scan", () => {
    const policies = dev.template.findResources("AWS::IAM::Policy") as Record<string, PolicyResource>;
    const actions = actionsOf(
      Object.values(policies).flatMap((policy) => policy.Properties?.PolicyDocument?.Statement ?? []),
    );
    expect(actions.filter((action) => action.endsWith(":*") || action === "*")).toEqual([]);
    expect(actions).not.toContain("dynamodb:Scan");
  });

  it("scopes every dynamodb statement to a table of this stack, never *", () => {
    const tableIds = [RECIPES_TABLE_ID, communityTableId(dev.template)];
    const policies = dev.template.findResources("AWS::IAM::Policy") as Record<
      string,
      PolicyResource
    >;
    const dynamoStatements = Object.values(policies)
      .flatMap((policy) => policy.Properties?.PolicyDocument?.Statement ?? [])
      .filter((statement) =>
        actionsOf([statement]).some((action) => action.startsWith("dynamodb:")),
      );

    expect(dynamoStatements.length).toBeGreaterThanOrEqual(15);
    for (const statement of dynamoStatements) {
      const resourceJson = JSON.stringify(statement.Resource);
      expect(tableIds.some((id) => resourceJson.includes(id))).toBe(true);
      expect(resourceJson).not.toBe('"*"');
    }
  });

  it("gives each action only the table that its code path uses", () => {
    // A transaction needs the action of each item on that item's table.
    expect(tablesFor("CreateRecipeFunction", "dynamodb:PutItem")).toEqual(["recipes", "community"]);
    expect(tablesFor("UpdateRecipeFunction", "dynamodb:UpdateItem")).toEqual(["recipes"]);
    expect(tablesFor("DeleteRecipeFunction", "dynamodb:DeleteItem")).toEqual(["recipes", "community"]);
    expect(tablesFor("DeleteRecipeFunction", "dynamodb:Query")).toEqual(["community"]);
    expect(tablesFor("DeleteRecipeFunction", "dynamodb:BatchWriteItem")).toEqual(["community"]);
    expect(tablesFor("ListRecipesFunction", "dynamodb:BatchGetItem")).toEqual(["recipes"]);
    expect(tablesFor("ListCommentsFunction", "dynamodb:Query")).toEqual(["community"]);
    expect(tablesFor("CreateCommentFunction", "dynamodb:ConditionCheckItem")).toEqual(["recipes"]);
    expect(tablesFor("CreateCommentFunction", "dynamodb:PutItem")).toEqual(["community"]);
    expect(tablesFor("DeleteCommentFunction", "dynamodb:DeleteItem")).toEqual(["community"]);
    expect(tablesFor("GetRatingFunction", "dynamodb:GetItem")).toEqual(["community"]);
    expect(tablesFor("PutRatingFunction", "dynamodb:GetItem")).toEqual(["recipes", "community"]);
    expect(tablesFor("PutRatingFunction", "dynamodb:PutItem")).toEqual(["community"]);
    expect(tablesFor("PutRatingFunction", "dynamodb:UpdateItem")).toEqual(["recipes"]);
    expect(tablesFor("ListMyRecipesFunction", "dynamodb:Query")).toEqual(["community"]);
    expect(tablesFor("ListMyRecipesFunction", "dynamodb:BatchGetItem")).toEqual(["recipes"]);
  });

  it("limits every s3 object statement to the uploads prefix of the image bucket", () => {
    const policies = dev.template.findResources("AWS::IAM::Policy") as Record<string, PolicyResource>;
    const s3Statements = Object.values(policies)
      .flatMap((policy) => policy.Properties?.PolicyDocument?.Statement ?? [])
      .filter((statement) => actionsOf([statement]).some((action) => action.startsWith("s3:")));
    expect(s3Statements.length).toBeGreaterThanOrEqual(4);
    for (const statement of s3Statements) {
      expect(JSON.stringify(statement.Resource)).toContain("/uploads/*");
    }
  });
});

describe("log retention", () => {
  it("every log group in dev keeps logs for two weeks", () => {
    const logGroups = dev.template.findResources(
      "AWS::Logs::LogGroup",
    ) as Record<string, { Properties?: { RetentionInDays?: number } }>;
    expect(Object.keys(logGroups).length).toBeGreaterThanOrEqual(15);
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
  const allTables = dev.template.findResources("AWS::DynamoDB::Table") as Record<
    string,
    TableResource
  >;
  const tables = { [RECIPES_TABLE_ID]: allTables[RECIPES_TABLE_ID] ?? {} };
  const searchCapableFunctions = (): FunctionResource[] =>
    Object.values(
      dev.template.findResources("AWS::Lambda::Function") as Record<string, FunctionResource>,
    ).filter((fn) => "VECTOR_INDEX_NAME" in (fn.Properties?.Environment?.Variables ?? {}));

  it("keeps the table's logical id, so CloudFormation does not replace the table", () => {
    expect(Object.keys(allTables)).toContain(RECIPES_TABLE_ID);
    dev.template.hasResourceProperties("AWS::DynamoDB::Table", {
      KeySchema: [{ AttributeName: "recipeId", KeyType: "HASH" }],
      VectorIndexes: Match.anyValue(),
    });
  });

  // A vector-indexed table takes one index creation or deletion per stack
  // operation, and Prod receives many commits in one operation. The community
  // features therefore add no index to this table.
  it("still has exactly one secondary index and one vector index", () => {
    const table = allTables[RECIPES_TABLE_ID] as {
      Properties?: { GlobalSecondaryIndexes?: unknown[]; VectorIndexes?: unknown[] };
    };
    expect(table.Properties?.GlobalSecondaryIndexes).toHaveLength(1);
    expect(table.Properties?.VectorIndexes).toHaveLength(1);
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

interface OperationJson {
  operationId?: string;
  security?: unknown[];
  responses?: Record<string, { headers?: Record<string, unknown> }>;
  "x-amazon-apigateway-integration"?: {
    type?: string;
    responses?: { default?: { statusCode?: string; responseParameters?: Record<string, string> } };
  };
}

const HTTP_METHODS = ["get", "post", "put", "delete"];
const PUBLIC_OPERATIONS = [
  "getRecipe",
  "listComments",
  "listCuisines",
  "listRecipes",
  "searchRecipes",
];
const PROTECTED_OPERATIONS = [
  "createComment",
  "createRecipe",
  "createUpload",
  "deleteComment",
  "deleteRecipe",
  "getMyRating",
  "listMyRecipes",
  "rateRecipe",
  "updateRecipe",
];

describe("API", () => {
  const apis = dev.template.findResources("AWS::ApiGateway::RestApi") as Record<
    string,
    { Properties?: { Body?: Record<string, unknown> } }
  >;
  const api = Object.values(apis)[0];
  const body = api?.Properties?.Body;
  const paths = (body?.paths ?? {}) as Record<string, Record<string, OperationJson>>;
  const operations = Object.values(paths).flatMap((path) =>
    Object.entries(path)
      .filter(([method]) => HTTP_METHODS.includes(method))
      .map(([, operation]) => operation),
  );

  it("has no unresolved placeholders in the synthesized definition", () => {
    expect(JSON.stringify(body)).not.toMatch(/\$\{[A-Za-z]+\}/);
  });

  it("checks the ID token against the user pool of this stack", () => {
    const components = body?.components as
      | { securitySchemes?: Record<string, Record<string, unknown>> }
      | undefined;
    const scheme = components?.securitySchemes?.CognitoAuth;
    expect(scheme?.name).toBe("Authorization");
    expect(scheme?.["x-amazon-apigateway-authtype"]).toBe("cognito_user_pools");
    const [userPoolId] = Object.keys(dev.template.findResources("AWS::Cognito::UserPool"));
    expect(scheme?.["x-amazon-apigateway-authorizer"]).toEqual({
      type: "cognito_user_pools",
      providerARNs: [{ "Fn::GetAtt": [userPoolId, "Arn"] }],
    });
  });

  it("leaves the five read operations public", () => {
    const publicOperations = operations
      .filter((operation) => operation.security === undefined)
      .map((operation) => operation.operationId)
      .sort();
    expect(publicOperations).toEqual(PUBLIC_OPERATIONS);
  });

  it("puts every write and every per-user read behind the Cognito authorizer", () => {
    const protectedOperations = operations.filter((operation) => operation.security !== undefined);
    expect(protectedOperations.map((operation) => operation.operationId).sort()).toEqual(
      PROTECTED_OPERATIONS,
    );
    for (const operation of protectedOperations) {
      expect(operation.security).toEqual([{ CognitoAuth: [] }]);
    }
  });

  it("answers the CORS preflight of every path with a mock integration and no authorizer", () => {
    expect(Object.keys(paths).length).toBe(9);
    for (const [path, methods] of Object.entries(paths)) {
      const preflight = methods.options;
      expect(preflight, `${path} has no OPTIONS method`).toBeDefined();
      expect(preflight?.security).toBeUndefined();
      const integration = preflight?.["x-amazon-apigateway-integration"];
      expect(integration?.type).toBe("mock");
      const headers = integration?.responses?.default?.responseParameters ?? {};
      expect(headers["method.response.header.Access-Control-Allow-Origin"]).toBe("'*'");
      expect(headers["method.response.header.Access-Control-Allow-Headers"]).toBe(
        "'Content-Type,Authorization'",
      );
      const allowed = headers["method.response.header.Access-Control-Allow-Methods"] ?? "";
      for (const method of Object.keys(methods)) {
        expect(allowed, `${path} preflight`).toContain(method.toUpperCase());
      }
    }
  });

  it("adds the CORS header to every gateway-generated error", () => {
    const gatewayResponses = body?.["x-amazon-apigateway-gateway-responses"] as Record<
      string,
      { responseParameters?: Record<string, string> }
    >;
    for (const type of ["DEFAULT_4XX", "DEFAULT_5XX", "BAD_REQUEST_BODY"]) {
      expect(
        gatewayResponses[type]?.responseParameters?.[
          "gatewayresponse.header.Access-Control-Allow-Origin"
        ],
        type,
      ).toBe("'*'");
    }
  });

  it("throttles the stage at 50 rps and the search route, which calls Bedrock, at 10 rps", () => {
    dev.template.hasResourceProperties("AWS::ApiGateway::Stage", {
      StageName: "prod",
      MethodSettings: Match.arrayWith([
        Match.objectLike({
          HttpMethod: "*",
          ResourcePath: "/*",
          ThrottlingRateLimit: 50,
          ThrottlingBurstLimit: 100,
        }),
        Match.objectLike({
          HttpMethod: "POST",
          ResourcePath: "/~1recipes~1search",
          ThrottlingRateLimit: 10,
          ThrottlingBurstLimit: 20,
        }),
      ]),
    });
  });

  it("has no API key and no usage plan: a public site cannot keep a key secret", () => {
    dev.template.resourceCountIs("AWS::ApiGateway::ApiKey", 0);
    dev.template.resourceCountIs("AWS::ApiGateway::UsagePlan", 0);
    expect(JSON.stringify(body)).not.toContain("x-api-key");
  });

  it("grants apigateway invoke permission on all thirteen functions", () => {
    const permissions = dev.template.findResources(
      "AWS::Lambda::Permission",
    ) as Record<string, { Properties?: { Principal?: string } }>;
    const apiPermissions = Object.values(permissions).filter(
      (permission) =>
        permission.Properties?.Principal === "apigateway.amazonaws.com",
    );
    expect(apiPermissions).toHaveLength(14);
  });
});

describe("API custom domain", () => {
  it("serves the dev API at api.dev.previa.food over TLS 1.2", () => {
    dev.template.hasResourceProperties("AWS::ApiGateway::DomainName", {
      DomainName: "api.dev.previa.food",
      EndpointConfiguration: { Types: ["REGIONAL"] },
      SecurityPolicy: "TLS_1_2",
    });
    dev.template.resourceCountIs("AWS::ApiGateway::BasePathMapping", 1);
  });

  it("serves the prod API at api.previa.food", () => {
    prod.template.hasResourceProperties("AWS::ApiGateway::DomainName", {
      DomainName: "api.previa.food",
    });
  });

  // Dev and Prod share one hosted zone: the dev names are one label deeper.
  it("validates the certificate of each stage through the one hosted zone", () => {
    dev.template.hasResourceProperties("AWS::CertificateManager::Certificate", {
      DomainName: "api.dev.previa.food",
      ValidationMethod: "DNS",
      DomainValidationOptions: [
        { DomainName: "api.dev.previa.food", HostedZoneId: "Z086519623EFKGNDNS83D" },
      ],
    });
    prod.template.hasResourceProperties("AWS::CertificateManager::Certificate", {
      DomainName: "api.previa.food",
      DomainValidationOptions: [
        { DomainName: "api.previa.food", HostedZoneId: "Z086519623EFKGNDNS83D" },
      ],
    });
  });

  it("points an alias record in the hosted zone at the API domain", () => {
    dev.template.hasResourceProperties("AWS::Route53::RecordSet", {
      Name: "api.dev.previa.food.",
      Type: "A",
      HostedZoneId: "Z086519623EFKGNDNS83D",
      AliasTarget: Match.anyValue(),
    });
    prod.template.hasResourceProperties("AWS::Route53::RecordSet", {
      Name: "api.previa.food.",
      Type: "A",
      HostedZoneId: "Z086519623EFKGNDNS83D",
    });
  });

  it("gives a sandbox stage no domain, certificate, or record", () => {
    sandbox.template.resourceCountIs("AWS::ApiGateway::DomainName", 0);
    sandbox.template.resourceCountIs("AWS::CertificateManager::Certificate", 0);
    sandbox.template.resourceCountIs("AWS::Route53::RecordSet", 0);
  });
});

describe("user pool", () => {
  it("lets a visitor sign up with an email address, a name, and a strong password", () => {
    dev.template.hasResourceProperties("AWS::Cognito::UserPool", {
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
      UsernameAttributes: ["email"],
      AutoVerifiedAttributes: ["email"],
      Policies: {
        PasswordPolicy: {
          MinimumLength: 8,
          RequireLowercase: true,
          RequireUppercase: true,
          RequireNumbers: true,
          RequireSymbols: true,
        },
      },
      Schema: Match.arrayWith([Match.objectLike({ Name: "name", Required: true, Mutable: true })]),
    });
  });

  it("names the site in the email that carries the sign-up code", () => {
    dev.template.hasResourceProperties("AWS::Cognito::UserPool", {
      VerificationMessageTemplate: {
        DefaultEmailOption: "CONFIRM_WITH_CODE",
        EmailSubject: "Your Previa verification code",
        EmailMessage: "Your Previa verification code is {####}",
      },
    });
  });

  it("has one public client with SRP sign-in and no client secret", () => {
    dev.template.resourceCountIs("AWS::Cognito::UserPoolClient", 1);
    dev.template.hasResourceProperties("AWS::Cognito::UserPoolClient", {
      GenerateSecret: false,
      PreventUserExistenceErrors: "ENABLED",
      ExplicitAuthFlows: Match.arrayWith(["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]),
    });
  });

  it("carries the environment tag that limits the pipeline's test-user permissions", () => {
    dev.template.hasResourceProperties("AWS::Cognito::UserPool", {
      UserPoolTags: { "recipecatalog:environment": "Dev" },
    });
    prod.template.hasResourceProperties("AWS::Cognito::UserPool", {
      UserPoolTags: { "recipecatalog:environment": "Prod" },
    });
  });

  it("keeps the accounts when the prod stack is deleted, and not in dev", () => {
    prod.template.hasResource("AWS::Cognito::UserPool", {
      DeletionPolicy: "Retain",
      Properties: { DeletionProtection: "ACTIVE" },
    });
    dev.template.hasResource("AWS::Cognito::UserPool", { DeletionPolicy: "Delete" });
  });
});

describe("recipe images", () => {
  it("keeps the bucket private and accepts browser uploads through CORS", () => {
    dev.template.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      CorsConfiguration: {
        CorsRules: [Match.objectLike({ AllowedMethods: ["POST"], AllowedOrigins: ["*"] })],
      },
    });
  });

  it("serves images through CloudFront with origin access control, HTTPS only", () => {
    dev.template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
    dev.template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: "redirect-to-https" }),
      }),
    });
    dev.template.hasResourceProperties("AWS::S3::BucketPolicy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: "s3:GetObject",
            Principal: { Service: "cloudfront.amazonaws.com" },
          }),
        ]),
      },
    });
  });

  it("keeps the images when the prod stack is deleted", () => {
    prod.template.hasResource("AWS::S3::Bucket", { DeletionPolicy: "Retain" });
    prod.template.resourceCountIs("Custom::S3AutoDeleteObjects", 0);
  });

  it("gives the image URL base to every function that returns recipes", () => {
    for (const constructId of [
      "GetRecipeFunction",
      "ListRecipesFunction",
      "SearchRecipesFunction",
      "ListMyRecipesFunction",
      "AppSyncResolverFunction",
    ]) {
      const variables =
        functionByConstructId(dev.template, constructId).fn.Properties?.Environment?.Variables ?? {};
      expect(JSON.stringify(variables.IMAGE_BASE_URL), constructId).toContain("DomainName");
    }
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

  it("grants the list function dynamodb:Query on the list index only", () => {
    const roleId = roleOf(dev.template, "ListRecipesFunction");
    const statements = statementsForRole(dev.template, roleId);

    const queryStatement = statements.find((statement) =>
      actionsOf([statement]).includes("dynamodb:Query"),
    );
    expect(JSON.stringify(queryStatement?.Resource)).toContain("/index/RecipeListIndex");
    // The page comes from the index. The items come from the table.
    const batchStatement = statements.find((statement) =>
      actionsOf([statement]).includes("dynamodb:BatchGetItem"),
    );
    expect(JSON.stringify(batchStatement?.Resource)).not.toContain("/index/");
  });
});

describe("cuisine counts function", () => {
  it("grants dynamodb:Query on the list index and nothing else", () => {
    const statements = statementsForRole(dev.template, roleOf(dev.template, "ListCuisinesFunction"));
    const dynamoStatements = statements.filter((statement) =>
      actionsOf([statement]).some((action) => action.startsWith("dynamodb:")),
    );

    expect(dynamoStatements).toHaveLength(1);
    const resource = JSON.stringify(dynamoStatements[0]?.Resource);
    expect(resource).toContain("/index/RecipeListIndex");
    expect(resource).toContain(RECIPES_TABLE_ID);
  });

  it("gives the function the table and the list index, and no image or community setting", () => {
    const variables =
      functionByConstructId(dev.template, "ListCuisinesFunction").fn.Properties?.Environment
        ?.Variables ?? {};

    expect(Object.keys(variables).sort()).toEqual(["LIST_INDEX_NAME", "TABLE_NAME"]);
  });

  it("serves GET /cuisines from that function with no authorizer", () => {
    const apis = dev.template.findResources("AWS::ApiGateway::RestApi") as Record<
      string,
      { Properties?: { Body?: { paths?: Record<string, Record<string, OperationJson>> } } }
    >;
    const operation = Object.values(apis)[0]?.Properties?.Body?.paths?.["/cuisines"]?.get;

    expect(operation?.operationId).toBe("listCuisines");
    expect(operation?.security).toBeUndefined();
    expect(JSON.stringify(operation?.["x-amazon-apigateway-integration"])).toContain(
      functionByConstructId(dev.template, "ListCuisinesFunction").logicalId,
    );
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

    expect(sandbox.stackName).toBe("Sandbox-ci-Recipecatalog");
  });
});

describe("stack outputs", () => {
  it("exposes the API URLs: the stage URL and the custom domain URL", () => {
    dev.template.hasOutput("ApiUrl", {});
    dev.template.hasOutput("ApiBaseUrl", { Value: "https://api.dev.previa.food/" });
    prod.template.hasOutput("ApiBaseUrl", { Value: "https://api.previa.food/" });
  });

  it("falls back to the stage URL as the base URL of a sandbox", () => {
    const outputs = sandbox.template.findOutputs("*") as Record<string, { Value?: unknown }>;
    expect(outputs.ApiBaseUrl?.Value).toEqual(outputs.ApiUrl?.Value);
  });

  it("exposes what the web build needs: the user pool, its client, and the image host", () => {
    dev.template.hasOutput("UserPoolId", {});
    dev.template.hasOutput("UserPoolClientId", {});
    dev.template.hasOutput("ImagesBaseUrl", {});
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

  it("grants the lambdalith exactly the union of the six cores' admin-path actions", () => {
    const roleId = findFunctionRoleByEnvVars(dev.template, [
      "VECTOR_INDEX_NAME",
      "LIST_INDEX_NAME",
    ]);
    expect(roleId).toBe(roleOf(dev.template, "AppSyncResolverFunction"));
    const actions = actionsOf(statementsForRole(dev.template, roleId));
    const dynamoActions = [
      ...new Set(actions.filter((action) => action.startsWith("dynamodb:"))),
    ].sort();
    expect(dynamoActions).toEqual([
      "dynamodb:BatchGetItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:DeleteItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:SearchVectors",
      "dynamodb:UpdateItem",
    ]);
    expect(actions.filter((action) => action.startsWith("bedrock:"))).toEqual([
      "bedrock:InvokeModel",
    ]);
    expect(actions).not.toContain("dynamodb:*");
    // The curator path writes a recipe with no owner, so it never writes an
    // owner pointer: PutItem covers the recipes table only.
    expect(tablesFor("AppSyncResolverFunction", "dynamodb:PutItem")).toEqual(["recipes"]);
  });
});
