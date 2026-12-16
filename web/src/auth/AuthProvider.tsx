import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { AuthClient, AuthUser, SignInOutcome } from "./types";

export type AuthStatus = "loading" | "signedOut" | "signedIn";

export interface AuthContextValue {
  readonly status: AuthStatus;
  readonly user: AuthUser | null;
  /** For flows that do not change the session: sign-up, codes, password reset. */
  readonly client: AuthClient;
  readonly signIn: (email: string, password: string) => Promise<SignInOutcome>;
  readonly signOut: () => Promise<void>;
  /** Reads the session again, for example after the API rejects the token. */
  readonly refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Cache entries that belong to one person: their rating, their recipes. */
export const PERSONAL_QUERY_ROOT = "me";

interface AuthProviderProps {
  readonly client: AuthClient;
  readonly children: ReactNode;
}

interface SessionState {
  readonly status: AuthStatus;
  readonly user: AuthUser | null;
}

export const AuthProvider = ({ client, children }: AuthProviderProps) => {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<SessionState>({ status: "loading", user: null });

  const refresh = useCallback(async () => {
    const user = await client.currentUser().catch(() => null);
    setSession({ status: user ? "signedIn" : "signedOut", user });
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const outcome = await client.signIn(email, password);
      if (outcome === "signedIn") await refresh();
      return outcome;
    },
    [client, refresh],
  );

  const signOut = useCallback(async () => {
    await client.signOut();
    // The next person at this browser must not see the last person's data.
    queryClient.removeQueries({ queryKey: [PERSONAL_QUERY_ROOT] });
    setSession({ status: "signedOut", user: null });
  }, [client, queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...session, client, signIn, signOut, refresh }),
    [session, client, signIn, signOut, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextValue => {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth needs an AuthProvider above it");
  return value;
};
