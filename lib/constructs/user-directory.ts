import { Duration, Tags } from "aws-cdk-lib";
import type { RemovalPolicy } from "aws-cdk-lib";
import {
  AccountRecovery,
  UserPool,
  VerificationEmailStyle,
} from "aws-cdk-lib/aws-cognito";
import type { UserPoolClient } from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";
import { ENVIRONMENT_TAG } from "../stage-config";

export interface UserDirectoryProps {
  /** The stage name. It becomes the value of the environment tag. */
  readonly environmentName: string;
  readonly removalPolicy: RemovalPolicy;
  /** Prod keeps the accounts: the pool refuses deletion. */
  readonly deletionProtection: boolean;
  /**
   * Lets a caller that has IAM permission on this pool sign a user in with a
   * password. The pipeline needs it to get tokens for its test users. A
   * browser cannot use it, because it has no AWS credentials.
   */
  readonly allowAdminPasswordSignIn: boolean;
}

const MIN_PASSWORD_LENGTH = 8;
const SESSION_TOKEN_HOURS = 1;
const REFRESH_TOKEN_DAYS = 30;

/**
 * The accounts of the people who write recipes, comments, and ratings. A
 * visitor signs up with an email address, a display name, and a password, and
 * confirms the address with a code that Cognito sends by email.
 */
export class UserDirectory extends Construct {
  readonly userPool: UserPool;
  readonly webClient: UserPoolClient;

  constructor(scope: Construct, id: string, props: UserDirectoryProps) {
    super(scope, id);

    this.userPool = new UserPool(this, "UserPool", {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true },
        // The display name on recipes and comments (the `name` claim).
        fullname: { required: true, mutable: true },
      },
      passwordPolicy: {
        minLength: MIN_PASSWORD_LENGTH,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      userVerification: {
        emailStyle: VerificationEmailStyle.CODE,
        emailSubject: "Your Previa verification code",
        emailBody: "Your Previa verification code is {####}",
      },
      removalPolicy: props.removalPolicy,
      deletionProtection: props.deletionProtection,
    });
    Tags.of(this.userPool).add(ENVIRONMENT_TAG, props.environmentName);

    // A browser application cannot keep a client secret, so the client has
    // none. It signs in with SRP: the password never leaves the browser.
    this.webClient = this.userPool.addClient("WebClient", {
      generateSecret: false,
      authFlows: { userSrp: true, adminUserPassword: props.allowAdminPasswordSignIn },
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      idTokenValidity: Duration.hours(SESSION_TOKEN_HOURS),
      accessTokenValidity: Duration.hours(SESSION_TOKEN_HOURS),
      refreshTokenValidity: Duration.days(REFRESH_TOKEN_DAYS),
    });
  }
}
