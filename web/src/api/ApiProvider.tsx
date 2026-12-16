import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type { ApiClient } from "./client";

const ApiContext = createContext<ApiClient | null>(null);

interface ApiProviderProps {
  readonly client: ApiClient;
  readonly children: ReactNode;
}

export const ApiProvider = ({ client, children }: ApiProviderProps) => (
  <ApiContext.Provider value={client}>{children}</ApiContext.Provider>
);

export const useApi = (): ApiClient => {
  const client = useContext(ApiContext);
  if (!client) throw new Error("useApi needs an ApiProvider above it");
  return client;
};
