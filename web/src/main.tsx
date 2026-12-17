import "@fontsource/gloock/400.css";
import "@fontsource-variable/figtree/index.css";
import "./styles/index.css";

import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { ApiProvider } from "./api/ApiProvider";
import { createApiClient } from "./api/client";
import { createQueryClient } from "./api/queries";
import { App } from "./App";
import { AuthProvider } from "./auth/AuthProvider";
import { createAmplifyAuthClient } from "./auth/amplifyAuthClient";
import { createMockAuthClient } from "./auth/mockAuthClient";
import { ToastProvider } from "./components/Toast";
import { parseConfig } from "./config";
import { ROUTER_USES_TRANSITIONS } from "./routing";

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root element");
const root = createRoot(container);

const result = parseConfig(import.meta.env, import.meta.env.PROD);

if (!result.ok) {
  // A build with missing variables says so plainly, on the page and in the console.
  console.error("Previa configuration is not valid", result.problems);
  root.render(
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-6">
      <h1 className="text-title">Previa is not set up yet</h1>
      <p className="text-ink-soft">
        This build is missing its connection settings. Set the variables from web/.env.example,
        then build again.
      </p>
      <ul className="list-disc pl-5 text-ink-soft">
        {result.problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </main>,
  );
} else {
  const { config } = result;
  // `import.meta.env.PROD` is a constant in a build, so the bundler drops the
  // mock client from a production bundle.
  const authClient =
    !import.meta.env.PROD && config.authMode === "mock"
      ? createMockAuthClient()
      : createAmplifyAuthClient(config);
  const apiClient = createApiClient({
    baseUrl: config.apiUrl,
    getIdToken: () => authClient.idToken(),
  });

  root.render(
    <StrictMode>
      <QueryClientProvider client={createQueryClient()}>
        <BrowserRouter useTransitions={ROUTER_USES_TRANSITIONS}>
          <AuthProvider client={authClient}>
            <ApiProvider client={apiClient}>
              <ToastProvider>
                <App />
              </ToastProvider>
            </ApiProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
}
