import { EndpointType, SecurityPolicy } from "aws-cdk-lib/aws-apigateway";
import type { RestApiBase } from "aws-cdk-lib/aws-apigateway";
import { Certificate, CertificateValidation } from "aws-cdk-lib/aws-certificatemanager";
import { ARecord, HostedZone, RecordTarget } from "aws-cdk-lib/aws-route53";
import { ApiGatewayDomain } from "aws-cdk-lib/aws-route53-targets";
import { Construct } from "constructs";
import { apiDomainNameOf } from "../stage-config";
import type { SiteDomain } from "../stage-config";

export interface ApiDomainProps {
  readonly api: RestApiBase;
  readonly site: SiteDomain;
}

/**
 * Serves the API at `api.<site domain>`: a certificate that CloudFormation
 * validates through the hosted zone, a regional API Gateway domain mapped to
 * the deployed stage, and an alias record. The zone can hold more than one
 * stage, so the zone name comes from the configuration and not from the name
 * of the site.
 *
 * The API and the site still have different origins (`api.x` and `x`), so the
 * API also sends CORS headers. The shared parent domain does not remove them.
 */
export class ApiDomain extends Construct {
  readonly domainName: string;
  /** `https://api.<site domain>/`, with the trailing slash of a stage URL. */
  readonly baseUrl: string;

  constructor(scope: Construct, id: string, props: ApiDomainProps) {
    super(scope, id);

    this.domainName = apiDomainNameOf(props.site);
    const zone = HostedZone.fromHostedZoneAttributes(this, "Zone", {
      hostedZoneId: props.site.hostedZoneId,
      zoneName: props.site.zoneName,
    });

    const certificate = new Certificate(this, "Certificate", {
      domainName: this.domainName,
      validation: CertificateValidation.fromDns(zone),
    });

    const domain = props.api.addDomainName("CustomDomain", {
      domainName: this.domainName,
      certificate,
      endpointType: EndpointType.REGIONAL,
      securityPolicy: SecurityPolicy.TLS_1_2,
    });

    new ARecord(this, "AliasRecord", {
      zone,
      recordName: this.domainName,
      target: RecordTarget.fromAlias(new ApiGatewayDomain(domain)),
    });

    this.baseUrl = `https://${this.domainName}/`;
  }
}
