import { fileURLToPath } from "node:url";
import { CustomResource, Duration, Validations } from "aws-cdk-lib";
import type { RemovalPolicy } from "aws-cdk-lib";
import { CfnTable } from "aws-cdk-lib/aws-dynamodb";
import type { Table } from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Architecture, Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup } from "aws-cdk-lib/aws-logs";
import type { RetentionDays } from "aws-cdk-lib/aws-logs";
import { Provider } from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";
import { lambdaBundling } from "../lambda-defaults";

export interface InlineFilterAttribute {
  readonly name: string;
  readonly type: "S" | "N";
}

export interface VectorIndexProps {
  /** A table that this app defines. An imported table has no L1 resource to change. */
  readonly table: Table;
  readonly indexName: string;
  readonly vectorAttributeName: string;
  readonly dimensions: number;
  readonly distanceFunction: "COSINE" | "EUCLIDEAN" | "DOT_PRODUCT";
  readonly inlineFilterAttributes: InlineFilterAttribute[];
  readonly projectionType: "ALL" | "KEYS_ONLY";
  readonly logRetention: RetentionDays;
  readonly logRemovalPolicy: RemovalPolicy;
}

const HANDLER_MEMORY_MB = 256;
const READINESS_RESOURCE_TYPE = "Custom::VectorIndexReady";
/** cfn-lint rule "AttributeDefinitions does not match KeySchema attributes". */
const UNUSED_ATTRIBUTE_DEFINITION_RULE = "CloudFormation-Validate::E3039";

/** The L2 Table has no vector index API, so the index goes on its L1 resource. */
const cfnTableOf = (table: Table): CfnTable => {
  const resource = table.node.defaultChild;
  if (!(resource instanceof CfnTable)) {
    throw new Error("VectorIndex needs a Table that has an AWS::DynamoDB::Table resource");
  }
  return resource;
};

/**
 * Every search schema attribute must be in the table's AttributeDefinitions.
 * The L2 Table and its L1 resource share one array. An attribute that this
 * function adds therefore also takes part in the L2 duplicate and type checks
 * when a later secondary index uses the same attribute as a key.
 */
const declareFilterAttributes = (cfnTable: CfnTable, filters: InlineFilterAttribute[]): void => {
  if (filters.length === 0) return;
  // The rule counts key schemas only. DynamoDB requires these definitions.
  Validations.of(cfnTable).acknowledge({
    id: UNUSED_ATTRIBUTE_DEFINITION_RULE,
    reason: "Vector index SearchSchema attributes must be in AttributeDefinitions",
  });
  const definitions = cfnTable.attributeDefinitions;
  if (!Array.isArray(definitions)) {
    throw new Error("VectorIndex cannot add to attribute definitions that are a token");
  }
  for (const filter of filters) {
    const existing = definitions.find(
      (definition): definition is CfnTable.AttributeDefinitionProperty =>
        "attributeName" in definition && definition.attributeName === filter.name,
    );
    if (existing === undefined) {
      definitions.push({ attributeName: filter.name, attributeType: filter.type });
      continue;
    }
    if (existing.attributeType !== filter.type) {
      throw new Error(
        `Vector index filter ${filter.name} has type ${filter.type}, but the table defines it as ${existing.attributeType}`,
      );
    }
  }
};

const declareVectorIndex = (cfnTable: CfnTable, props: VectorIndexProps): void => {
  const declared = cfnTable.vectorIndexes ?? [];
  if (!Array.isArray(declared)) {
    throw new Error("VectorIndex cannot add to vector indexes that are a token");
  }
  cfnTable.vectorIndexes = [
    ...declared,
    {
      indexName: props.indexName,
      vectorAttribute: { attributeName: props.vectorAttributeName },
      dimensions: props.dimensions,
      distanceFunction: props.distanceFunction,
      projection: { projectionType: props.projectionType },
      // CloudFormation rejects an empty SearchSchema list.
      ...(props.inlineFilterAttributes.length > 0 && {
        searchSchema: props.inlineFilterAttributes.map((filter) => ({
          attributeName: filter.name,
          searchSchemaElementType: "INLINE_FILTER",
        })),
      }),
    },
  ];
};

/**
 * Declares a DynamoDB vector index on the table's CloudFormation resource
 * (`VectorIndexes`) and holds the deployment until the index can serve
 * searches.
 *
 * CloudFormation starts the index build and continues. It does not wait for
 * the index, and `SearchVectors` fails while an index builds. The readiness
 * resource in this construct polls DescribeTable until the index is ACTIVE
 * with no backfill. Add a dependency on this construct to each resource that
 * must not change before the index is ready.
 *
 * The readiness resource owns nothing: the table resource creates and deletes
 * the index. Index configuration is immutable, and CloudFormation creates or
 * deletes one index per stack operation. To replace an index, add a second
 * VectorIndex with a new name and deploy; then remove the old one and deploy
 * again.
 */
export class VectorIndex extends Construct {
  constructor(scope: Construct, id: string, props: VectorIndexProps) {
    super(scope, id);

    const cfnTable = cfnTableOf(props.table);
    declareFilterAttributes(cfnTable, props.inlineFilterAttributes);
    declareVectorIndex(cfnTable, props);

    const entry = (file: string): string =>
      fileURLToPath(new URL(`../../custom-resources/vector-index-ready/${file}`, import.meta.url));

    const onEvent = new NodejsFunction(this, "OnEvent", {
      entry: entry("on-event.ts"),
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: HANDLER_MEMORY_MB,
      timeout: Duration.seconds(30),
      bundling: lambdaBundling,
      logGroup: new LogGroup(this, "OnEventLogs", {
        retention: props.logRetention,
        removalPolicy: props.logRemovalPolicy,
      }),
    });

    const isComplete = new NodejsFunction(this, "IsComplete", {
      entry: entry("is-complete.ts"),
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: HANDLER_MEMORY_MB,
      timeout: Duration.seconds(30),
      bundling: lambdaBundling,
      logGroup: new LogGroup(this, "IsCompleteLogs", {
        retention: props.logRetention,
        removalPolicy: props.logRemovalPolicy,
      }),
    });
    isComplete.addToRolePolicy(
      new PolicyStatement({
        actions: ["dynamodb:DescribeTable"],
        resources: [props.table.tableArn],
      }),
    );

    const provider = new Provider(this, "Provider", {
      onEventHandler: onEvent,
      isCompleteHandler: isComplete,
      queryInterval: Duration.seconds(15),
      // Backfill on a pre-populated table can take a while; fresh tables are fast.
      totalTimeout: Duration.minutes(30),
      logGroup: new LogGroup(this, "ProviderLogs", {
        retention: props.logRetention,
        removalPolicy: props.logRemovalPolicy,
      }),
    });

    // The reference to the table name makes CloudFormation create or update
    // this resource after the table update that starts the index build.
    new CustomResource(this, "Ready", {
      serviceToken: provider.serviceToken,
      resourceType: READINESS_RESOURCE_TYPE,
      properties: {
        TableName: props.table.tableName,
        IndexName: props.indexName,
      },
    });
  }
}
