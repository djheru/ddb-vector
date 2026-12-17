import { describe, expect, it } from "vitest";
import { SITE_DOMAINS, apiDomainNameOf, siteDomainNameOf } from "../lib/stage-config";
import type { SiteDomain } from "../lib/stage-config";

describe("site domains", () => {
  it("puts the prod site at the apex of the hosted zone and the dev site one label under it", () => {
    expect(siteDomainNameOf(SITE_DOMAINS.prod)).toBe("previa.food");
    expect(siteDomainNameOf(SITE_DOMAINS.dev)).toBe("dev.previa.food");
  });

  it("puts each API at api. under the site of its stage", () => {
    expect(apiDomainNameOf(SITE_DOMAINS.prod)).toBe("api.previa.food");
    expect(apiDomainNameOf(SITE_DOMAINS.dev)).toBe("api.dev.previa.food");
  });

  it("keeps the records of both stages in the one hosted zone", () => {
    expect(SITE_DOMAINS.dev.hostedZoneId).toBe("Z086519623EFKGNDNS83D");
    expect(SITE_DOMAINS.prod.hostedZoneId).toBe(SITE_DOMAINS.dev.hostedZoneId);
    expect(SITE_DOMAINS.prod.zoneName).toBe(SITE_DOMAINS.dev.zoneName);
  });

  // Two stages on one name would make the second deployment take the site
  // (or fail on the API domain name) of the first.
  it("gives no two stages the same site name", () => {
    const names = Object.values(SITE_DOMAINS).map(siteDomainNameOf);
    expect(new Set(names).size).toBe(names.length);
  });

  it("builds a name for a site under a zone that is itself a subdomain", () => {
    const site: SiteDomain = { zoneName: "apps.example.com", hostedZoneId: "Z0", sitePrefix: "qa" };
    expect(siteDomainNameOf(site)).toBe("qa.apps.example.com");
    expect(apiDomainNameOf(site)).toBe("api.qa.apps.example.com");
  });
});
