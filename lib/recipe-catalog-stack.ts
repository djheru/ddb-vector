import type { StackProps } from "aws-cdk-lib";
import { CfnOutput, Duration, Expiration, RemovalPolicy, Stack, Stage } from "aws-cdk-lib";
import { ApiDefinition, SpecRestApi } from "aws-cdk-lib/aws-apigateway";
import {
  AuthorizationType,
  Code,
  Definition,
  FunctionRuntime,
  GraphqlApi,
} from "aws-cdk-lib/aws-appsync";
import {
  AttributeType,
  BillingMode,
  ProjectionType,
  Table,
} from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { Architecture, Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import { fileURLToPath } from "node:url";
import { EMBEDDING_DIMENSIONS } from "../functions/shared/types";
import { ApiDomain } from "./constructs/api-domain";
import { ImageStore } from "./constructs/image-store";
import { UserDirectory } from "./constructs/user-directory";
import { VectorIndex } from "./constructs/vector-index";
import { lambdaBundling } from "./lambda-defaults";
import { loadApiDefinition } from "./openapi";
import type { SiteDomain, StageName } from "./stage-config";

export type { StageName } from "./stage-config";

export interface RecipecatalogStackProps extends StackProps {
  readonly stage: StageName;
  readonly embeddingModelId?: string;
  /**
   * The site domain. The API gets the `api.` name under it. A stage with no
   * domain (a personal sandbox) serves the API at its API Gateway address.
   */
  readonly domain?: SiteDomain;
}

export const DEFAULT_EMBEDDING_MODEL_ID = "amazon.titan-embed-text-v2:0";

const VECTOR_INDEX_NAME = "RecipeEmbeddingIndexV3";
const VECTOR_ATTRIBUTE_NAME = "embedding";
const LIST_INDEX_NAME = "RecipeListIndex";
// The list reads recipe ids from this index and loads the items from the
// table, so that a new recipe attribute needs no index change. The projection
// stays as it was created: an index is replaced, never edited, and the table
// takes one index operation per deployment.
const LIST_INDEX_PROJECTED_ATTRIBUTES = [
  "cuisine",
  "description",
  "dietary",
  "prepTimeMinutes",
  "cookTimeMinutes",
  "servings",
  "ingredients",
  "steps",
];
// Calibrated to Titan Text Embeddings V2's compressed cosine range: measured
// cross-vocabulary paraphrase matches score ~0.21-0.26 similarity, so 0.3
// silently drops them; 0.15 keeps them while still cutting noise-level hits.
const DEFAULT_SIMILARITY_THRESHOLD = "0.15";
const LAMBDA_MEMORY_MB = 256;
const LAMBDA_TIMEOUT_SECONDS = 15;
// The read operations are public, so these limits are the only brake on an
// anonymous caller. The search limit is lower because every search calls
// Bedrock for an embedding.
const STAGE_THROTTLE_RATE = 50;
const STAGE_THROTTLE_BURST = 100;
const SEARCH_THROTTLE_RATE = 10;
const SEARCH_THROTTLE_BURST = 20;
const SEARCH_METHOD = "/recipes/search/POST";
const API_STAGE_NAME = "prod";

export class RecipecatalogStack extends Stack {
  /** The API Gateway stage URL. It exists in every stage. */
  readonly apiUrl: CfnOutput;
  /** The URL that clients use: the custom domain when the stage has one. */
  readonly apiBaseUrl: CfnOutput;
  readonly graphqlUrl: CfnOutput;
  readonly graphqlApiId: CfnOutput;
  readonly userPoolId: CfnOutput;
  readonly userPoolClientId: CfnOutput;
  readonly imagesBaseUrl: CfnOutput;

  constructor(scope: Construct, id: string, props: RecipecatalogStackProps) {
    super(scope, id, props);

    const isProd = props.stage === "prod";
    const removalPolicy = isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
    const logRetention = isProd
      ? RetentionDays.ONE_MONTH
      : RetentionDays.TWO_WEEKS;
    const embeddingModelId =
      props.embeddingModelId ?? DEFAULT_EMBEDDING_MODEL_ID;
    // "Dev", "Prod", or "Sandbox-<name>".
    const environmentName = Stage.of(this)?.stageName || this.stackName;

    const table = new Table(this, "RecipesTable", {
      partitionKey: { name: "recipeId", type: AttributeType.STRING },
      // Vector indexes require on-demand capacity mode.
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy,
      deletionProtection: isProd,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: isProd },
    });

    // Sparse list index: every recipe carries entityType = "RECIPE", giving a
    // scan-free, name-ordered listing. Items written before this index existed
    // lack the attribute and stay invisible to the list until re-written.
    table.addGlobalSecondaryIndex({
      indexName: LIST_INDEX_NAME,
      partitionKey: { name: "entityType", type: AttributeType.STRING },
      sortKey: { name: "name", type: AttributeType.STRING },
      projectionType: ProjectionType.INCLUDE,
      nonKeyAttributes: LIST_INDEX_PROJECTED_ATTRIBUTES,
    });

    // Comments, ratings, and the recipes-of-a-user pointers. They live in a
    // second table so that the recipes table needs no new index: each access
    // pattern here is a Query on the partition key.
    //   RECIPE#<recipeId> / COMMENT#<uuidv7>   one comment, newest last
    //   RECIPE#<recipeId> / RATING#<userId>    one rating per user and recipe
    //   USER#<userId>     / RECIPE#<recipeId>  one recipe that the user owns
    const communityTable = new Table(this, "CommunityTable", {
      partitionKey: { name: "pk", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy,
      deletionProtection: isProd,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: isProd },
    });

    const users = new UserDirectory(this, "Users", {
      environmentName,
      removalPolicy,
      deletionProtection: isProd,
      // Only the pipeline's validation of a non-prod stage signs in this way.
      allowAdminPasswordSignIn: !isProd,
    });

    const images = new ImageStore(this, "Images", {
      retain: isProd,
      comment: `${environmentName} recipe images`,
    });

    const makeFunction = (
      id: string,
      dir: string,
      environment: Record<string, string>,
    ): NodejsFunction =>
      new NodejsFunction(this, id, {
        entry: fileURLToPath(
          new URL(`../functions/${dir}/index.ts`, import.meta.url),
        ),
        runtime: Runtime.NODEJS_24_X,
        architecture: Architecture.ARM_64,
        memorySize: LAMBDA_MEMORY_MB,
        timeout: Duration.seconds(LAMBDA_TIMEOUT_SECONDS),
        bundling: lambdaBundling,
        environment,
        logGroup: new LogGroup(this, `${id}Logs`, {
          retention: logRetention,
          removalPolicy,
        }),
      });

    const recipesEnv = { TABLE_NAME: table.tableName };
    const communityEnv = { COMMUNITY_TABLE_NAME: communityTable.tableName };
    const embeddingEnv = { EMBEDDING_MODEL_ID: embeddingModelId };
    const listEnv = { LIST_INDEX_NAME };
    const searchEnv = {
      VECTOR_INDEX_NAME,
      SIMILARITY_THRESHOLD: DEFAULT_SIMILARITY_THRESHOLD,
    };
    // A function that returns recipes turns each image key into a URL.
    const imageReadEnv = { IMAGE_BASE_URL: images.baseUrl };
    // A function that replaces or deletes a recipe deletes its image.
    const imageWriteEnv = { IMAGE_BUCKET_NAME: images.bucket.bucketName };

    const createRecipeFunction = makeFunction("CreateRecipeFunction", "create-recipe", {
      ...recipesEnv,
      ...communityEnv,
      ...embeddingEnv,
    });
    const getRecipeFunction = makeFunction("GetRecipeFunction", "get-recipe", {
      ...recipesEnv,
      ...imageReadEnv,
    });
    const updateRecipeFunction = makeFunction("UpdateRecipeFunction", "update-recipe", {
      ...recipesEnv,
      ...embeddingEnv,
      ...imageWriteEnv,
    });
    const deleteRecipeFunction = makeFunction("DeleteRecipeFunction", "delete-recipe", {
      ...recipesEnv,
      ...communityEnv,
      ...imageWriteEnv,
    });
    const searchRecipesFunction = makeFunction("SearchRecipesFunction", "search-recipes", {
      ...recipesEnv,
      ...embeddingEnv,
      ...searchEnv,
      ...imageReadEnv,
    });
    const listRecipesFunction = makeFunction("ListRecipesFunction", "list-recipes", {
      ...recipesEnv,
      ...listEnv,
      ...imageReadEnv,
    });
    // The cuisine counts come from the list index alone. The function returns
    // no recipe, so it needs no image setting.
    const listCuisinesFunction = makeFunction("ListCuisinesFunction", "list-cuisines", {
      ...recipesEnv,
      ...listEnv,
    });
    const listCommentsFunction = makeFunction("ListCommentsFunction", "list-comments", {
      ...communityEnv,
    });
    const createCommentFunction = makeFunction("CreateCommentFunction", "create-comment", {
      ...recipesEnv,
      ...communityEnv,
    });
    const deleteCommentFunction = makeFunction("DeleteCommentFunction", "delete-comment", {
      ...communityEnv,
    });
    const getRatingFunction = makeFunction("GetRatingFunction", "get-rating", {
      ...communityEnv,
    });
    const putRatingFunction = makeFunction("PutRatingFunction", "put-rating", {
      ...recipesEnv,
      ...communityEnv,
    });
    const createUploadFunction = makeFunction("CreateUploadFunction", "create-upload", {
      ...imageWriteEnv,
    });
    const listMyRecipesFunction = makeFunction("ListMyRecipesFunction", "list-my-recipes", {
      ...recipesEnv,
      ...communityEnv,
      ...imageReadEnv,
    });

    // Explicit least-privilege statements instead of the broad grant* bundles.
    // Note the empty account field: foundation models are account-less.
    const bedrockModelArn = `arn:${this.partition}:bedrock:${this.region}::foundation-model/${embeddingModelId}`;
    const recipes = table.tableArn;
    const community = communityTable.tableArn;
    // Query against a GSI authorizes on the index ARN, not the table ARN.
    const listIndex = `${table.tableArn}/index/${LIST_INDEX_NAME}`;
    // SearchVectors is its own IAM action; grantReadData does not include it.
    const vectorSearch = [table.tableArn, `${table.tableArn}/index/*`];
    const uploads = images.uploadsArn;
    const grant = (
      fn: NodejsFunction,
      actions: string[],
      resources: string[],
    ): void => {
      fn.addToRolePolicy(new PolicyStatement({ actions, resources }));
    };

    // A transaction authorizes each of its items separately: the action of
    // the item (PutItem, UpdateItem, ConditionCheckItem) on the table of the
    // item. No function needs a dynamodb:TransactWriteItems permission.
    grant(createRecipeFunction, ["dynamodb:PutItem"], [recipes, community]);
    grant(createRecipeFunction, ["bedrock:InvokeModel"], [bedrockModelArn]);

    grant(getRecipeFunction, ["dynamodb:GetItem"], [recipes]);

    grant(updateRecipeFunction, ["dynamodb:UpdateItem"], [recipes]);
    grant(updateRecipeFunction, ["bedrock:InvokeModel"], [bedrockModelArn]);
    grant(updateRecipeFunction, ["s3:DeleteObject"], [uploads]);

    grant(deleteRecipeFunction, ["dynamodb:DeleteItem"], [recipes, community]);
    grant(deleteRecipeFunction, ["dynamodb:Query", "dynamodb:BatchWriteItem"], [community]);
    grant(deleteRecipeFunction, ["s3:DeleteObject"], [uploads]);

    grant(searchRecipesFunction, ["dynamodb:SearchVectors"], vectorSearch);
    grant(searchRecipesFunction, ["bedrock:InvokeModel"], [bedrockModelArn]);

    grant(listRecipesFunction, ["dynamodb:Query"], [listIndex]);
    grant(listRecipesFunction, ["dynamodb:BatchGetItem"], [recipes]);

    grant(listCuisinesFunction, ["dynamodb:Query"], [listIndex]);

    grant(listCommentsFunction, ["dynamodb:Query"], [community]);

    grant(createCommentFunction, ["dynamodb:ConditionCheckItem"], [recipes]);
    grant(createCommentFunction, ["dynamodb:PutItem"], [community]);

    grant(deleteCommentFunction, ["dynamodb:DeleteItem"], [community]);

    grant(getRatingFunction, ["dynamodb:GetItem"], [community]);

    grant(putRatingFunction, ["dynamodb:GetItem"], [recipes, community]);
    grant(putRatingFunction, ["dynamodb:PutItem"], [community]);
    grant(putRatingFunction, ["dynamodb:UpdateItem"], [recipes]);

    // The function signs a POST policy. S3 checks the upload against the
    // permissions of the signer, so the signer needs PutObject on the prefix.
    grant(createUploadFunction, ["s3:PutObject"], [uploads]);

    grant(listMyRecipesFunction, ["dynamodb:Query"], [community]);
    grant(listMyRecipesFunction, ["dynamodb:BatchGetItem"], [recipes]);

    // The table resource declares the index (CloudFormation `VectorIndexes`).
    // The construct also holds the deployment until the index is ready.
    const vectorIndex = new VectorIndex(this, "RecipeVectorIndex", {
      table,
      indexName: VECTOR_INDEX_NAME,
      vectorAttributeName: VECTOR_ATTRIBUTE_NAME,
      dimensions: EMBEDDING_DIMENSIONS,
      distanceFunction: "COSINE",
      inlineFilterAttributes: [
        { name: "cuisine", type: "S" },
        { name: "prepTimeMinutes", type: "N" },
        { name: "cookTimeMinutes", type: "N" },
        { name: "servings", type: "N" },
      ],
      projectionType: "ALL",
      logRetention,
      logRemovalPolicy: removalPolicy,
    });
    // CloudFormation must switch VECTOR_INDEX_NAME only after the new index
    // is ACTIVE. CloudFormation does not wait for a vector index, and the
    // name is a plain string, so the functions have no implicit dependency on
    // index readiness. Without this explicit dependency, CloudFormation can
    // update a function while the new index still backfills, and
    // SearchVectors fails until the backfill ends.
    searchRecipesFunction.node.addDependency(vectorIndex);

    // Each REST operation names its function with a placeholder in the
    // contract. The key here is the placeholder name without `${...}`.
    const restFunctions: Record<string, NodejsFunction> = {
      CreateRecipeFunctionArn: createRecipeFunction,
      GetRecipeFunctionArn: getRecipeFunction,
      UpdateRecipeFunctionArn: updateRecipeFunction,
      DeleteRecipeFunctionArn: deleteRecipeFunction,
      SearchRecipesFunctionArn: searchRecipesFunction,
      ListRecipesFunctionArn: listRecipesFunction,
      ListCuisinesFunctionArn: listCuisinesFunction,
      ListCommentsFunctionArn: listCommentsFunction,
      CreateCommentFunctionArn: createCommentFunction,
      DeleteCommentFunctionArn: deleteCommentFunction,
      GetRatingFunctionArn: getRatingFunction,
      PutRatingFunctionArn: putRatingFunction,
      CreateUploadFunctionArn: createUploadFunction,
      ListMyRecipesFunctionArn: listMyRecipesFunction,
    };
    const definition = loadApiDefinition({
      "${Partition}": this.partition,
      "${Region}": this.region,
      // The Cognito authorizer of the contract checks tokens of this pool.
      "${UserPoolArn}": users.userPool.userPoolArn,
      ...Object.fromEntries(
        Object.entries(restFunctions).map(([placeholder, fn]) => [
          `\${${placeholder}}`,
          fn.functionArn,
        ]),
      ),
    });

    const api = new SpecRestApi(this, "RecipeApi", {
      apiDefinition: ApiDefinition.fromInline(definition),
      deployOptions: {
        stageName: API_STAGE_NAME,
        throttlingRateLimit: STAGE_THROTTLE_RATE,
        throttlingBurstLimit: STAGE_THROTTLE_BURST,
        methodOptions: {
          [SEARCH_METHOD]: {
            throttlingRateLimit: SEARCH_THROTTLE_RATE,
            throttlingBurstLimit: SEARCH_THROTTLE_BURST,
          },
        },
      },
    });

    // SpecRestApi does not wire invoke permissions for the integrations.
    for (const fn of Object.values(restFunctions)) {
      fn.addPermission("ApiInvoke", {
        principal: new ServicePrincipal("apigateway.amazonaws.com"),
        sourceArn: api.arnForExecuteApi("*"),
      });
    }

    // A fresh stack must not serve traffic before the vector index exists.
    api.latestDeployment?.node.addDependency(vectorIndex);
    api.deploymentStage.node.addDependency(vectorIndex);

    const apiDomain = props.domain
      ? new ApiDomain(this, "ApiDomain", { api, site: props.domain })
      : undefined;

    // ---- GraphQL API: the six catalog operations behind AppSync ----
    // A single "lambdalith" data source serves every field; the function's
    // registry dispatches on Query/Mutation + fieldName. This transport is
    // the curator path: its API key is not a user, so a recipe that it creates
    // has no owner, and it can change or delete any recipe. Its IAM role is
    // the union of what the six cores need on that path: still exact actions,
    // still scoped to the resources of this stack.
    const appsyncFunction = makeFunction("AppSyncResolverFunction", "appsync", {
      ...recipesEnv,
      ...communityEnv,
      ...embeddingEnv,
      ...searchEnv,
      ...listEnv,
      ...imageReadEnv,
      ...imageWriteEnv,
    });
    // Same reason as the search function: wait for the vector index.
    appsyncFunction.node.addDependency(vectorIndex);
    grant(
      appsyncFunction,
      ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:BatchGetItem"],
      [recipes],
    );
    // A deleted recipe takes its owner pointer, comments, and ratings with it.
    grant(appsyncFunction, ["dynamodb:DeleteItem"], [recipes, community]);
    grant(appsyncFunction, ["dynamodb:BatchWriteItem"], [community]);
    grant(appsyncFunction, ["dynamodb:Query"], [listIndex, community]);
    grant(appsyncFunction, ["dynamodb:SearchVectors"], vectorSearch);
    grant(appsyncFunction, ["bedrock:InvokeModel"], [bedrockModelArn]);
    grant(appsyncFunction, ["s3:DeleteObject"], [uploads]);

    const graphqlApi = new GraphqlApi(this, "RecipeGraphqlApi", {
      name: `${this.stackName}-graphql`,
      definition: Definition.fromFile(
        fileURLToPath(new URL("../graphql/schema.graphql", import.meta.url)),
      ),
      authorizationConfig: {
        defaultAuthorization: {
          authorizationType: AuthorizationType.API_KEY,
          // 365 days is the AppSync maximum; rotation after that is manual.
          apiKeyConfig: { expires: Expiration.after(Duration.days(365)) },
        },
      },
    });
    // Same rule as the REST deployment: no traffic before the index exists.
    graphqlApi.node.addDependency(vectorIndex);
    // The schema references the API, not the function, so CloudFormation could
    // publish a new schema while the lambdalith still runs the old code. This
    // dependency makes the schema update wait for the function update.
    graphqlApi.node.addDependency(appsyncFunction);

    const lambdalithSource = graphqlApi.addLambdaDataSource(
      "LambdalithDataSource",
      appsyncFunction,
    );
    // One shared APPSYNC_JS handler: it forwards the context to the Lambda and
    // converts the returned envelope into typed GraphQL errors (util.error).
    // A direct resolver would flatten every thrown error to "Lambda:Unhandled".
    const resolverCode = Code.fromAsset(
      fileURLToPath(new URL("../graphql/resolver.js", import.meta.url)),
    );
    const graphqlFields: { typeName: "Query" | "Mutation"; fieldName: string }[] = [
      { typeName: "Query", fieldName: "getRecipe" },
      { typeName: "Query", fieldName: "listRecipes" },
      { typeName: "Query", fieldName: "searchRecipes" },
      { typeName: "Mutation", fieldName: "createRecipe" },
      { typeName: "Mutation", fieldName: "updateRecipe" },
      { typeName: "Mutation", fieldName: "deleteRecipe" },
    ];
    for (const { typeName, fieldName } of graphqlFields) {
      lambdalithSource.createResolver(`${typeName}${fieldName}Resolver`, {
        typeName,
        fieldName,
        runtime: FunctionRuntime.JS_1_0_0,
        code: resolverCode,
      });
    }

    this.graphqlUrl = new CfnOutput(this, "GraphqlUrl", {
      value: graphqlApi.graphqlUrl,
      description: "AppSync GraphQL endpoint",
    });
    this.graphqlApiId = new CfnOutput(this, "GraphqlApiId", {
      value: graphqlApi.apiId,
      description:
        "AppSync API id; fetch the api key with aws appsync list-api-keys --api-id",
    });

    this.apiUrl = new CfnOutput(this, "ApiUrl", {
      value: api.url,
      description: "API Gateway stage URL of the REST API",
    });
    this.apiBaseUrl = new CfnOutput(this, "ApiBaseUrl", {
      value: apiDomain?.baseUrl ?? api.url,
      description: "Base URL of the REST API for clients (the custom domain when there is one)",
    });
    this.userPoolId = new CfnOutput(this, "UserPoolId", {
      value: users.userPool.userPoolId,
      description: "Cognito user pool of the people who sign in",
    });
    this.userPoolClientId = new CfnOutput(this, "UserPoolClientId", {
      value: users.webClient.userPoolClientId,
      description: "Public app client of the user pool (no secret)",
    });
    this.imagesBaseUrl = new CfnOutput(this, "ImagesBaseUrl", {
      value: images.baseUrl,
      description: "Base URL of the recipe image distribution",
    });
  }
}
