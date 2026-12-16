import { z } from "zod";

export type AuthMode = "cognito" | "mock";

export interface AppConfig {
  readonly apiUrl: string;
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  readonly authMode: AuthMode;
}

export interface ConfigSuccess {
  readonly ok: true;
  readonly config: AppConfig;
}

export interface ConfigFailure {
  readonly ok: false;
  readonly problems: string[];
}

export type ConfigResult = ConfigSuccess | ConfigFailure;

const envSchema = z.object({
  VITE_API_URL: z.url({ protocol: /^https?$/, error: "must be an http or https URL" }),
  VITE_USER_POOL_ID: z.string().min(1, "is missing"),
  VITE_USER_POOL_CLIENT_ID: z.string().min(1, "is missing"),
  VITE_AUTH_MODE: z.enum(["cognito", "mock"]).optional(),
});

const stripTrailingSlashes = (url: string): string => url.replace(/\/+$/, "");

/**
 * Reads the build-time variables. A production build never uses the mock
 * account store, whatever VITE_AUTH_MODE says.
 */
export const parseConfig = (env: Record<string, unknown>, isProduction: boolean): ConfigResult => {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`),
    };
  }
  const requestedMode = parsed.data.VITE_AUTH_MODE ?? "cognito";
  return {
    ok: true,
    config: {
      apiUrl: stripTrailingSlashes(parsed.data.VITE_API_URL),
      userPoolId: parsed.data.VITE_USER_POOL_ID,
      userPoolClientId: parsed.data.VITE_USER_POOL_CLIENT_ID,
      authMode: isProduction ? "cognito" : requestedMode,
    },
  };
};
