export type StageName = "dev" | "prod";

export interface SiteDomain {
  /** The name of the Route 53 public hosted zone that holds the records of the stage. */
  readonly zoneName: string;
  readonly hostedZoneId: string;
  /**
   * The label of the site under the zone: "dev" gives `dev.<zone name>`. An
   * empty string puts the site at the apex of the zone.
   */
  readonly sitePrefix: string;
}

/**
 * The public hosted zone exists before the first deployment. It is in the
 * same account as the stages, and the name servers at the registrar of the
 * domain are the name servers of this zone. Dev and Prod share the zone, so
 * each stage needs its own `sitePrefix`.
 */
const PREVIA_ZONE = { zoneName: "previa.food", hostedZoneId: "Z086519623EFKGNDNS83D" } as const;

export const SITE_DOMAINS = {
  dev: { ...PREVIA_ZONE, sitePrefix: "dev" },
  prod: { ...PREVIA_ZONE, sitePrefix: "" },
} as const satisfies Record<StageName, SiteDomain>;

/** The address of the web site: the zone name, or the site prefix under it. */
export const siteDomainNameOf = (site: SiteDomain): string =>
  site.sitePrefix === "" ? site.zoneName : `${site.sitePrefix}.${site.zoneName}`;

export const API_SUBDOMAIN = "api";

/** The address of the API: `api.` under the site of the same stage. */
export const apiDomainNameOf = (site: SiteDomain): string =>
  `${API_SUBDOMAIN}.${siteDomainNameOf(site)}`;

/**
 * Tag key on the user pool and on the web hosting app and branch. The value is
 * the stage name ("Dev", "Prod", "Sandbox-<name>"). The pipeline cannot name a
 * stage resource by ARN, because the stage stacks deploy after the pipeline
 * stack. The ValidateDev role uses this tag on the user pool as an IAM
 * condition instead. No IAM policy reads the tag on the web hosting app or its
 * branch: Amplify checks a deployment on paths under the branch, and those
 * paths have no tags (see `webDeployRoleNameOf`).
 */
export const ENVIRONMENT_TAG = "recipecatalog:environment";

/**
 * The name of the role of the pipeline step that uploads the web build of a
 * stage ("Dev", "Prod"). The pipeline stack creates the role with this name and
 * no Amplify permission. The web stack of the stage knows the id of its
 * Amplify app, so it gives the role its permissions on that app only. The
 * fixed name is the link between the two stacks: a CloudFormation reference
 * cannot go from a stage stack back to the pipeline stack.
 */
export const webDeployRoleNameOf = (stageName: string): string =>
  `Recipecatalog-WebDeploy-${stageName}`;

/** The one branch of each web hosting app. The pipeline deploys builds to it. */
export const WEB_BRANCH_NAME = "main";
