const NEXT_PARAM = "next";
const HOME = "/";

/**
 * Only same-site paths are followed after sign-in. Anything else (a full URL,
 * a protocol-relative "//host" address) falls back to the home page.
 */
export const safeNextPath = (raw: string | null): string => {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return HOME;
  return raw;
};

export const nextPathFrom = (params: URLSearchParams): string =>
  safeNextPath(params.get(NEXT_PARAM));

const withNext = (path: string, next: string): string =>
  next === HOME ? path : `${path}?${new URLSearchParams({ [NEXT_PARAM]: next }).toString()}`;

export const signInHref = (next: string = HOME): string => withNext("/sign-in", safeNextPath(next));

export const signUpHref = (next: string = HOME): string => withNext("/sign-up", safeNextPath(next));
