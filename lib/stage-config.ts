export type StageName = "dev" | "prod";

export interface SiteDomain {
  /** The address of the web site. The API address is `api.` under it. */
  readonly domainName: string;
  /** The Route 53 public hosted zone whose name is `domainName`. */
  readonly hostedZoneId: string;
}

/**
 * The public hosted zones exist before the first deployment. Each one is in
 * the same account as its stage, and its parent zone delegates to it.
 */
export const SITE_DOMAINS = {
  dev: { domainName: "recipes-dev.philipdamra.dev", hostedZoneId: "Z02980511A0SGU6C60MTY" },
  prod: { domainName: "recipes.philipdamra.dev", hostedZoneId: "Z079114226XLB6GXAEAO5" },
} as const satisfies Record<StageName, SiteDomain>;

export const API_SUBDOMAIN = "api";

export const apiDomainNameOf = (site: SiteDomain): string => `${API_SUBDOMAIN}.${site.domainName}`;

/**
 * Tag key on the user pool and on the web hosting app and branch. The value is
 * the stage name ("Dev", "Prod", "Sandbox-<name>"). The pipeline cannot name a
 * stage resource by ARN, because the stage stacks deploy after the pipeline
 * stack. The pipeline roles use this tag as an IAM condition instead.
 */
export const ENVIRONMENT_TAG = "recipecatalog:environment";

/** The one branch of each web hosting app. The pipeline deploys builds to it. */
export const WEB_BRANCH_NAME = "main";
