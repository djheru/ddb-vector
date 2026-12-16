import { RemovalPolicy } from "aws-cdk-lib";
import {
  CachePolicy,
  Distribution,
  HttpVersion,
  PriceClass,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods } from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export interface ImageStoreProps {
  /** `true` keeps the bucket and its objects when the stack is deleted. */
  readonly retain: boolean;
  readonly comment: string;
}

/** Key prefix of every upload. The function policies name it. */
export const UPLOADS_PREFIX = "uploads/";
/** Seconds that a browser can reuse the preflight answer for an upload. */
const UPLOAD_CORS_MAX_AGE_SECONDS = 3000;

/**
 * Recipe images. The bucket is private. A browser writes to it only with a
 * presigned POST that the upload function signs, and reads only through the
 * CloudFront distribution, which signs its origin requests (origin access
 * control).
 */
export class ImageStore extends Construct {
  readonly bucket: Bucket;
  readonly distribution: Distribution;
  /** `https://<distribution domain>`, with no trailing slash. */
  readonly baseUrl: string;
  /** The ARN pattern of every uploaded object. */
  readonly uploadsArn: string;

  constructor(scope: Construct, id: string, props: ImageStoreProps) {
    super(scope, id);

    this.bucket = new Bucket(this, "Bucket", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // The presigned POST policy authorizes an upload, not the page origin.
      // The origin list is open so that a local development server works.
      cors: [
        {
          allowedMethods: [HttpMethods.POST],
          allowedOrigins: ["*"],
          allowedHeaders: ["*"],
          maxAge: UPLOAD_CORS_MAX_AGE_SECONDS,
        },
      ],
      removalPolicy: props.retain ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      // CloudFormation cannot delete a bucket that has objects.
      autoDeleteObjects: !props.retain,
    });

    this.distribution = new Distribution(this, "Distribution", {
      comment: props.comment,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        // An image key is never written twice, so a long cache time is safe.
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
      },
      priceClass: PriceClass.PRICE_CLASS_100,
      httpVersion: HttpVersion.HTTP2_AND_3,
    });

    this.baseUrl = `https://${this.distribution.distributionDomainName}`;
    this.uploadsArn = this.bucket.arnForObjects(`${UPLOADS_PREFIX}*`);
  }
}
