import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { AppStage } from "../lib/app-stage";
import { SITE_DOMAINS, webDeployRoleNameOf } from "../lib/stage-config";

const TEST_ENV = { account: "111111111111", region: "us-east-1" };
// The web stack has no Lambda code, but the stage also holds the API stack.
const NO_BUNDLING_CONTEXT = { "aws:cdk:bundling-stacks": [] };

const synthWeb = (
  id: string,
  stage: "dev" | "prod",
  withDomain: boolean,
  webDeployRoleName?: string,
): { template: Template; stackName: string } => {
  const app = new App({ context: NO_BUNDLING_CONTEXT });
  const appStage = new AppStage(app, id, {
    stage,
    env: TEST_ENV,
    ...(withDomain ? { domain: SITE_DOMAINS[stage] } : {}),
    ...(webDeployRoleName ? { webDeployRoleName } : {}),
  });
  return {
    template: Template.fromStack(appStage.webStack),
    stackName: appStage.webStack.stackName,
  };
};

// The pipeline gives Dev and Prod the name of its web deploy role. A sandbox
// has no pipeline.
const dev = synthWeb("Dev", "dev", true, webDeployRoleNameOf("Dev"));
const prod = synthWeb("Prod", "prod", true, webDeployRoleNameOf("Prod"));
const sandbox = synthWeb("Sandbox-ci", "dev", false);

interface DeployPolicyResource {
  Properties?: {
    Roles?: unknown[];
    PolicyDocument?: {
      Statement?: { Effect?: string; Action?: string[]; Resource?: unknown[]; Condition?: unknown }[];
    };
  };
}

const deployPoliciesOf = (template: Template): DeployPolicyResource[] =>
  Object.values(template.findResources("AWS::IAM::Policy") as Record<string, DeployPolicyResource>);

const logicalIdOf = (template: Template, type: string): string => {
  const ids = Object.keys(template.findResources(type));
  if (ids.length !== 1) throw new Error(`Expected one ${type}, found ${ids.length}`);
  return ids[0]!;
};

interface AppResource {
  Properties?: {
    CustomHeaders?: string;
    CustomRules?: { Source?: string; Target?: string; Status?: string }[];
  };
}

interface HeaderRule {
  pattern: string;
  headers: { key: string; value: string }[];
}

/** The headers that Amplify adds to a response whose path matches the pattern. */
const headersFor = (template: Template, pattern: string): Record<string, string> => {
  const document = load(appOf(template).Properties?.CustomHeaders ?? "") as {
    customHeaders?: HeaderRule[];
  };
  const rule = (document.customHeaders ?? []).find((candidate) => candidate.pattern === pattern);
  if (!rule) throw new Error(`No header rule for ${pattern}`);
  return Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
};

const appOf = (template: Template): AppResource => {
  const apps = Object.values(template.findResources("AWS::Amplify::App") as Record<string, AppResource>);
  if (apps.length !== 1) throw new Error(`Expected one Amplify app, found ${apps.length}`);
  return apps[0]!;
};

describe("web hosting stack", () => {
  it("is a stack of its own in each stage", () => {
    expect(dev.stackName).toBe("Dev-RecipecatalogWeb");
    expect(prod.stackName).toBe("Prod-RecipecatalogWeb");
    expect(sandbox.stackName).toBe("Sandbox-ci-RecipecatalogWeb");
  });

  it("has one Amplify app with no repository: the pipeline uploads each build", () => {
    dev.template.resourceCountIs("AWS::Amplify::App", 1);
    dev.template.hasResourceProperties("AWS::Amplify::App", {
      Platform: "WEB",
      Repository: Match.absent(),
      AccessToken: Match.absent(),
      OauthToken: Match.absent(),
    });
  });

  it("has one branch that never builds by itself", () => {
    dev.template.resourceCountIs("AWS::Amplify::Branch", 1);
    dev.template.hasResourceProperties("AWS::Amplify::Branch", {
      BranchName: "main",
      EnableAutoBuild: false,
      Stage: "DEVELOPMENT",
    });
    prod.template.hasResourceProperties("AWS::Amplify::Branch", { Stage: "PRODUCTION" });
  });

  it("serves index.html for a client-side route and keeps a real file path as it is", () => {
    const rules = appOf(dev.template).Properties?.CustomRules ?? [];
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    expect(rule?.Target).toBe("/index.html");
    expect(rule?.Status).toBe("200");
    // Amplify writes a regular expression source between `</` and `/>`.
    const source = rule?.Source ?? "";
    expect(source.startsWith("</")).toBe(true);
    expect(source.endsWith("/>")).toBe(true);
    const pattern = new RegExp(source.slice(2, -2));
    for (const route of ["/", "/recipes/0190a1b2-0000-7000-8000-000000000000", "/search", "/me/recipes"]) {
      expect(pattern.test(route), route).toBe(true);
    }
    for (const file of ["/assets/index-abc123.js", "/assets/index-abc123.css", "/images/hero-table.jpg", "/favicon.svg"]) {
      expect(pattern.test(file), file).toBe(false);
    }
  });

  it("sends the security headers on every response", () => {
    const headers = headersFor(dev.template, "**");
    expect(headers["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["Content-Security-Policy"]).toBeDefined();
  });

  /** One directive of the policy as its list of sources. */
  const directive = (template: Template, name: string): string[] => {
    const policy = headersFor(template, "**")["Content-Security-Policy"] ?? "";
    const found = policy.split("; ").find((part) => part.startsWith(`${name} `));
    if (!found) throw new Error(`No ${name} directive`);
    return found.split(" ").slice(1);
  };

  it("loads code from the site only: no inline script and no other host", () => {
    expect(directive(dev.template, "default-src")).toEqual(["'self'"]);
    expect(directive(dev.template, "script-src")).toEqual(["'self'"]);
    expect(directive(dev.template, "object-src")).toEqual(["'none'"]);
    expect(directive(dev.template, "frame-ancestors")).toEqual(["'none'"]);
  });

  it("limits browser connections to the API of the same stage, Cognito, and the upload bucket", () => {
    expect(directive(dev.template, "connect-src")).toEqual([
      "'self'",
      "https://api.dev.previa.food",
      "https://cognito-idp.us-east-1.amazonaws.com",
      "https://*.s3.us-east-1.amazonaws.com",
      "https://*.s3.amazonaws.com",
    ]);
    expect(directive(prod.template, "connect-src")).toContain("https://api.previa.food");
    expect(directive(prod.template, "connect-src").join(" ")).not.toContain("api.dev.");
  });

  it("lets a sandbox site call the generated API Gateway address", () => {
    expect(directive(sandbox.template, "connect-src")).toContain(
      "https://*.execute-api.us-east-1.amazonaws.com",
    );
  });

  it("shows recipe images from CloudFront and local previews of a chosen file", () => {
    expect(directive(dev.template, "img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://*.cloudfront.net",
    ]);
  });

  it("caches the fingerprinted assets for a year and leaves every other file on the Amplify default", () => {
    expect(headersFor(dev.template, "/assets/*")["Cache-Control"]).toBe(
      "public, max-age=31536000, immutable",
    );
    // A second Cache-Control on index.html would compete with the asset rule.
    expect(headersFor(dev.template, "**")["Cache-Control"]).toBeUndefined();
  });

  // The Amplify Hosting guide adds a host name under a Route 53 zone as the
  // zone name plus a prefix, so each app names the zone. The prefix is the
  // only difference between the two stages.
  it("serves the dev site at dev.previa.food: the dev prefix of the hosted zone and nothing else", () => {
    dev.template.resourceCountIs("AWS::Amplify::Domain", 1);
    dev.template.hasResourceProperties("AWS::Amplify::Domain", {
      DomainName: "previa.food",
      EnableAutoSubDomain: false,
      SubDomainSettings: [{ Prefix: "dev", BranchName: Match.anyValue() }],
    });
  });

  it("serves the prod site at previa.food: the apex of the hosted zone and nothing else", () => {
    prod.template.resourceCountIs("AWS::Amplify::Domain", 1);
    prod.template.hasResourceProperties("AWS::Amplify::Domain", {
      DomainName: "previa.food",
      EnableAutoSubDomain: false,
      SubDomainSettings: [{ Prefix: "", BranchName: Match.anyValue() }],
    });
  });

  it("gives a sandbox no custom domain", () => {
    sandbox.template.resourceCountIs("AWS::Amplify::Domain", 0);
  });

  it.each([
    ["Dev", dev],
    ["Prod", prod],
  ])("gives the web deploy role of the pipeline its permissions (%s)", (stageName, { template }) => {
    const policies = deployPoliciesOf(template);
    expect(policies).toHaveLength(1);
    expect(policies[0]?.Properties?.Roles).toEqual([`Recipecatalog-WebDeploy-${stageName}`]);
  });

  it("lets the deploy role run a manual deployment on the branch of this app, and nothing else", () => {
    const statements = deployPoliciesOf(dev.template)[0]?.Properties?.PolicyDocument?.Statement ?? [];
    expect(statements).toHaveLength(1);
    const [statement] = statements;
    expect(statement?.Effect).toBe("Allow");
    expect([...(statement?.Action ?? [])].sort()).toEqual([
      "amplify:CreateDeployment",
      "amplify:GetJob",
      "amplify:ListJobs",
      "amplify:StartDeployment",
      "amplify:StopJob",
    ]);
    expect(statement?.Condition).toBeUndefined();

    // Amplify checks ListJobs on `<branch ARN>/jobs/*`, not on the branch ARN.
    // The statement names the branch of this stack and every path under it:
    // no wildcard in the app id, and no other branch.
    const branchArn = { "Fn::GetAtt": [logicalIdOf(dev.template, "AWS::Amplify::Branch"), "Arn"] };
    expect(statement?.Resource).toEqual([branchArn, { "Fn::Join": ["", [branchArn, "/*"]] }]);
  });

  it("gives a sandbox no deploy policy: no pipeline deploys to it", () => {
    sandbox.template.resourceCountIs("AWS::IAM::Policy", 0);
  });

  it("tags the app and the branch with the name of the stage", () => {
    const tag = { Key: "recipecatalog:environment", Value: "Dev" };
    dev.template.hasResourceProperties("AWS::Amplify::App", { Tags: Match.arrayWith([tag]) });
    dev.template.hasResourceProperties("AWS::Amplify::Branch", { Tags: Match.arrayWith([tag]) });
    prod.template.hasResourceProperties("AWS::Amplify::Branch", {
      Tags: Match.arrayWith([{ Key: "recipecatalog:environment", Value: "Prod" }]),
    });
  });

  it("creates no IAM role, no bucket, and no function", () => {
    for (const type of ["AWS::IAM::Role", "AWS::S3::Bucket", "AWS::Lambda::Function"]) {
      dev.template.resourceCountIs(type, 0);
    }
  });

  it("exposes the app id for deployments and the address of the site", () => {
    dev.template.hasOutput("WebAppId", {});
    dev.template.hasOutput("WebDefaultUrl", {});
    dev.template.hasOutput("WebUrl", { Value: "https://dev.previa.food" });
    prod.template.hasOutput("WebUrl", { Value: "https://previa.food" });
  });

  it("falls back to the generated address as the site address of a sandbox", () => {
    const outputs = sandbox.template.findOutputs("*") as Record<string, { Value?: unknown }>;
    expect(outputs.WebUrl?.Value).toEqual(outputs.WebDefaultUrl?.Value);
  });
});
