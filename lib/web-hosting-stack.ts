import type { StackProps } from "aws-cdk-lib";
import { CfnOutput, Stack, Stage, Tags } from "aws-cdk-lib";
import { CfnApp, CfnBranch, CfnDomain } from "aws-cdk-lib/aws-amplify";
import { Policy, PolicyStatement, Role } from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import { dump } from "js-yaml";
import {
  ENVIRONMENT_TAG,
  WEB_BRANCH_NAME,
  apiDomainNameOf,
  siteDomainNameOf,
} from "./stage-config";
import type { SiteDomain, StageName } from "./stage-config";

export interface WebHostingStackProps extends StackProps {
  readonly stage: StageName;
  /** The site domain. A stage with no domain serves the generated Amplify address. */
  readonly domain?: SiteDomain;
  /**
   * The name of the pipeline role that uploads the web build. The role must
   * exist before this stack deploys. A stage with no pipeline leaves it out.
   */
  readonly deployRoleName?: string;
}

/**
 * The calls of one manual deployment (`scripts/web-deploy.ts`): stop a job
 * that never started, create the deployment, start it, and read its result.
 */
const WEB_DEPLOY_ACTIONS = [
  "amplify:ListJobs",
  "amplify:StopJob",
  "amplify:CreateDeployment",
  "amplify:StartDeployment",
  "amplify:GetJob",
];

/**
 * A request for a path with no file extension is a client-side route, so the
 * answer is index.html with status 200. A path with one of these extensions is
 * a real file. Amplify writes a regular expression source between `</` and `/>`.
 */
const STATIC_FILE_EXTENSIONS = [
  "css",
  "gif",
  "ico",
  "jpg",
  "jpeg",
  "js",
  "json",
  "map",
  "png",
  "svg",
  "txt",
  "webmanifest",
  "webp",
  "woff",
  "woff2",
  "xml",
];
const SPA_REWRITE_SOURCE = `</^[^.]+$|\\.(?!(${STATIC_FILE_EXTENSIONS.join("|")})$)([^.]+$)/>`;

const ONE_YEAR_SECONDS = 31_536_000;

interface HeaderRule {
  pattern: string;
  headers: { key: string; value: string }[];
}

/**
 * The Content-Security-Policy of the site. The page loads code, styles, and
 * fonts from its own origin only. It connects to the API of its stage, to
 * Cognito for sign-in, and to S3 for a presigned image upload. Recipe images
 * come from the CloudFront distribution of the API stack.
 */
const contentSecurityPolicy = (apiOrigin: string, region: string): string =>
  [
    "default-src 'self'",
    "script-src 'self'",
    // React writes inline style attributes (for example, an image focal point).
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https://*.cloudfront.net",
    `connect-src 'self' ${apiOrigin} https://cognito-idp.${region}.amazonaws.com https://*.s3.${region}.amazonaws.com https://*.s3.amazonaws.com`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

const customHeaders = (apiOrigin: string, region: string): string => {
  const rules: HeaderRule[] = [
    {
      pattern: "**",
      headers: [
        {
          key: "Strict-Transport-Security",
          value: `max-age=${ONE_YEAR_SECONDS}; includeSubDomains`,
        },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: contentSecurityPolicy(apiOrigin, region) },
      ],
    },
    {
      // Vite puts a content hash in each asset file name, so a browser can
      // keep an asset for a year. Every other file keeps the Amplify default
      // (max-age=0): the browser checks index.html again on each visit.
      pattern: "/assets/*",
      headers: [
        { key: "Cache-Control", value: `public, max-age=${ONE_YEAR_SECONDS}, immutable` },
      ],
    },
  ];
  return dump({ customHeaders: rules }, { lineWidth: -1 });
};

/**
 * Amplify Hosting for the web application in `web/`. The app has no
 * repository connection. The pipeline builds the site with the outputs of the
 * API stack and uploads the build as a manual deployment, so the site of a
 * stage always matches the API of that stage.
 *
 * The stack holds no build and no secret. It stands apart from the API stack:
 * a change here cannot roll back the API.
 */
export class WebHostingStack extends Stack {
  readonly webAppId: CfnOutput;
  /** The generated Amplify address of the branch. It works without a domain. */
  readonly webDefaultUrl: CfnOutput;
  /** The address for people: the custom domain when the stage has one. */
  readonly webUrl: CfnOutput;

  constructor(scope: Construct, id: string, props: WebHostingStackProps) {
    super(scope, id, props);

    // "Dev", "Prod", or "Sandbox-<name>".
    const environmentName = Stage.of(this)?.stageName || this.stackName;
    const apiOrigin = props.domain
      ? `https://${apiDomainNameOf(props.domain)}`
      : `https://*.execute-api.${this.region}.amazonaws.com`;

    const app = new CfnApp(this, "WebApp", {
      name: `${environmentName}-recipecatalog-web`,
      description: `Recipe catalog web application (${environmentName})`,
      platform: "WEB",
      customRules: [{ source: SPA_REWRITE_SOURCE, target: "/index.html", status: "200" }],
      customHeaders: customHeaders(apiOrigin, this.region),
    });

    const branch = new CfnBranch(this, "MainBranch", {
      appId: app.attrAppId,
      branchName: WEB_BRANCH_NAME,
      stage: props.stage === "prod" ? "PRODUCTION" : "DEVELOPMENT",
      // No repository: only a manual deployment changes the site.
      enableAutoBuild: false,
    });

    // The tag names the stage of the app and the branch. No IAM policy reads it.
    Tags.of(this).add(ENVIRONMENT_TAG, environmentName);

    if (props.deployRoleName) {
      // The pipeline stack cannot name this app: it deploys before this stack.
      // So this stack gives the pipeline's deploy role its permissions.
      //
      // Amplify does not check every call on the branch ARN. On 2026-12-16 it
      // refused `ListJobs` on `<branch ARN>/jobs/*`, although the service
      // authorization reference lists the branch for that action. The
      // reference is not a safe source for the other actions either, so the
      // statement names the branch and every path under it. It names no other
      // app and no other branch. A tag condition cannot do this: a path under
      // a branch has no tags.
      new Policy(this, "WebDeployPolicy", {
        roles: [Role.fromRoleName(this, "PipelineWebDeployRole", props.deployRoleName)],
        statements: [
          new PolicyStatement({
            actions: WEB_DEPLOY_ACTIONS,
            resources: [branch.attrArn, `${branch.attrArn}/*`],
          }),
        ],
      });
    }

    const defaultUrl = `https://${branch.attrBranchName}.${app.attrDefaultDomain}`;

    if (props.domain) {
      // The hosted zone is in this account, so Amplify writes the certificate
      // validation record and the site record into it. The association names
      // the zone and the prefix names the site: this is the form that the
      // Amplify Hosting guide gives for a host name under a Route 53 zone
      // ("To add a subdomain only"). Dev and Prod share the zone, so each app
      // has an association on the same zone name with its own prefix. The
      // guide lets two apps share a domain when no host name is in both.
      new CfnDomain(this, "SiteDomain", {
        appId: app.attrAppId,
        domainName: props.domain.zoneName,
        enableAutoSubDomain: false,
        // An empty prefix maps the domain itself (the apex of the zone).
        subDomainSettings: [
          { prefix: props.domain.sitePrefix, branchName: branch.attrBranchName },
        ],
      });
    }

    this.webAppId = new CfnOutput(this, "WebAppId", {
      value: app.attrAppId,
      description: "Amplify app id; the pipeline deploys the web build to its main branch",
    });
    this.webDefaultUrl = new CfnOutput(this, "WebDefaultUrl", {
      value: defaultUrl,
      description: "Generated Amplify address of the site",
    });
    this.webUrl = new CfnOutput(this, "WebUrl", {
      value: props.domain ? `https://${siteDomainNameOf(props.domain)}` : defaultUrl,
      description: "Address of the site for people (the custom domain when there is one)",
    });
  }
}
