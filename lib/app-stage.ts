import type { CfnOutput, StageProps } from "aws-cdk-lib";
import { Stage } from "aws-cdk-lib";
import type { Construct } from "constructs";
import { RecipecatalogStack } from "./recipe-catalog-stack";
import type { SiteDomain, StageName } from "./stage-config";
import { WebHostingStack } from "./web-hosting-stack";

export interface AppStageProps extends StageProps {
  readonly stage: StageName;
  /**
   * The site domain of the stage. The pipeline sets it for Dev and Prod. A
   * personal sandbox leaves it out and gets the generated AWS addresses.
   */
  readonly domain?: SiteDomain;
  /**
   * The name of the pipeline role that uploads the web build of this stage
   * (`webDeployRoleNameOf`). The role must exist before the stage deploys. A
   * personal sandbox leaves it out: no pipeline deploys to it.
   */
  readonly webDeployRoleName?: string;
}

/**
 * Wraps the application stacks and re-exposes their outputs so the pipeline
 * can feed them to its steps via envFromCfnOutputs. Stack names come out as
 * Dev-Recipecatalog and Dev-RecipecatalogWeb (and the same for Prod and
 * Sandbox-<name>).
 */
export class AppStage extends Stage {
  readonly apiUrl: CfnOutput;
  readonly apiBaseUrl: CfnOutput;
  readonly graphqlUrl: CfnOutput;
  readonly graphqlApiId: CfnOutput;
  readonly userPoolId: CfnOutput;
  readonly userPoolClientId: CfnOutput;
  readonly webAppId: CfnOutput;
  readonly webDefaultUrl: CfnOutput;
  readonly webUrl: CfnOutput;
  /** The pipeline role that uploads the web build. A sandbox has none. */
  readonly webDeployRoleName: string | undefined;
  readonly stack: RecipecatalogStack;
  readonly webStack: WebHostingStack;

  constructor(scope: Construct, id: string, props: AppStageProps) {
    super(scope, id, props);
    const shared = {
      stage: props.stage,
      ...(props.domain ? { domain: props.domain } : {}),
    };
    this.webDeployRoleName = props.webDeployRoleName;
    this.stack = new RecipecatalogStack(this, "Recipecatalog", shared);
    this.webStack = new WebHostingStack(this, "RecipecatalogWeb", {
      ...shared,
      ...(props.webDeployRoleName ? { deployRoleName: props.webDeployRoleName } : {}),
    });

    this.apiUrl = this.stack.apiUrl;
    this.apiBaseUrl = this.stack.apiBaseUrl;
    this.graphqlUrl = this.stack.graphqlUrl;
    this.graphqlApiId = this.stack.graphqlApiId;
    this.userPoolId = this.stack.userPoolId;
    this.userPoolClientId = this.stack.userPoolClientId;
    this.webAppId = this.webStack.webAppId;
    this.webDefaultUrl = this.webStack.webDefaultUrl;
    this.webUrl = this.webStack.webUrl;
  }
}
