import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { PageSpinner } from "../components/Feedback";
import { useAuth } from "./AuthProvider";
import { signInHref } from "./redirect";

/**
 * Wraps a page that needs a signed-in person. A signed-out visitor goes to
 * the sign-in page and comes back to this address afterwards.
 */
export const RequireAuth = ({ children }: { readonly children: ReactNode }) => {
  const { status } = useAuth();
  const location = useLocation();

  if (status === "loading") return <PageSpinner label="Checking your session" />;
  if (status === "signedOut") {
    return <Navigate to={signInHref(`${location.pathname}${location.search}`)} replace />;
  }
  return <>{children}</>;
};
