import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { vi } from "vitest";
import type { Mock } from "vitest";
import { ApiProvider } from "../api/ApiProvider";
import type { ApiClient } from "../api/client";
import type { Comment, Recipe, SearchResult } from "../api/types";
import { AuthProvider } from "../auth/AuthProvider";
import type { AuthClient, AuthUser } from "../auth/types";
import { ToastProvider } from "../components/Toast";
import { ROUTER_USES_TRANSITIONS } from "../routing";

export const ADA: AuthUser = { userId: "user-ada", name: "Ada Okafor", email: "ada@example.com" };
export const BEN: AuthUser = { userId: "user-ben", name: "Ben Ruiz", email: "ben@example.com" };

export const recipeFixture = (overrides: Partial<Recipe> = {}): Recipe => ({
  recipeId: "carbonara",
  name: "Spaghetti Carbonara",
  cuisine: "italian",
  dietary: ["nut-free"],
  prepTimeMinutes: 10,
  cookTimeMinutes: 20,
  servings: 4,
  description: "Classic Roman pasta with eggs, pecorino cheese, pancetta, and black pepper.",
  ingredients: [
    { amount: "400", unit: "g", name: "spaghetti" },
    { amount: "200", unit: "g", name: "pancetta" },
  ],
  steps: ["Boil the spaghetti until just tender.", "Toss with the pancetta and the eggs."],
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  ratingCount: 0,
  ...overrides,
});

export const resultFixture = (overrides: Partial<SearchResult> = {}): SearchResult => ({
  recipeId: "carbonara",
  name: "Spaghetti Carbonara",
  cuisine: "italian",
  description: "Classic Roman pasta with eggs, pecorino cheese, pancetta, and black pepper.",
  prepTimeMinutes: 10,
  cookTimeMinutes: 20,
  servings: 4,
  ratingCount: 0,
  similarity: 0.4,
  distance: 0.6,
  ...overrides,
});

export const commentFixture = (overrides: Partial<Comment> = {}): Comment => ({
  commentId: "comment-1",
  recipeId: "carbonara",
  authorId: BEN.userId,
  authorName: BEN.name,
  body: "Take the pan off the heat before the eggs go in.",
  createdAt: "2026-12-12T19:05:00.000Z",
  ...overrides,
});

export type FakeApi = { [Name in keyof ApiClient]: Mock<ApiClient[Name]> };
export type FakeAuth = { [Name in keyof AuthClient]: Mock<AuthClient[Name]> };

const API_METHODS = [
  "listRecipes",
  "listCuisines",
  "getRecipe",
  "searchRecipes",
  "listComments",
  "createRecipe",
  "updateRecipe",
  "deleteRecipe",
  "createComment",
  "deleteComment",
  "getMyRating",
  "rateRecipe",
  "createUpload",
  "listMyRecipes",
] as const satisfies readonly (keyof ApiClient)[];

/** Every method rejects until the test gives it an answer, so a stray call is loud. */
export const createFakeApi = (): FakeApi =>
  Object.fromEntries(
    API_METHODS.map((name) => [
      name,
      vi.fn(() => Promise.reject(new Error(`ApiClient.${name} has no answer in this test`))),
    ]),
  ) as unknown as FakeApi;

export const createFakeAuth = (user: AuthUser | null = null): FakeAuth => ({
  currentUser: vi.fn(async () => user),
  idToken: vi.fn(async () => (user ? `token.${user.userId}` : null)),
  signIn: vi.fn(async () => "signedIn" as const),
  signUp: vi.fn(async () => undefined),
  confirmSignUp: vi.fn(async () => undefined),
  resendSignUpCode: vi.fn(async () => undefined),
  requestPasswordReset: vi.fn(async () => undefined),
  confirmPasswordReset: vi.fn(async () => undefined),
  signOut: vi.fn(async () => undefined),
});

/** Shows the router's address, so a test can check a redirect or a URL change. */
const LocationProbe = () => {
  const location = useLocation();
  return (
    <output data-testid="location" hidden>
      {location.pathname}
      {location.search}
    </output>
  );
};

export const currentLocation = (): string => screen.getByTestId("location").textContent ?? "";

interface AppRenderOptions {
  readonly route?: string;
  readonly api?: FakeApi;
  readonly auth?: FakeAuth;
  /** Shorthand for a fake auth client with this person signed in. */
  readonly user?: AuthUser | null;
}

interface AppRenderResult extends RenderResult {
  readonly api: FakeApi;
  readonly auth: FakeAuth;
  readonly queryClient: QueryClient;
}

/** Renders inside the same providers as main.tsx, with fakes at the edges. */
export const renderWithApp = (ui: ReactElement, options: AppRenderOptions = {}): AppRenderResult => {
  const api = options.api ?? createFakeApi();
  const auth = options.auth ?? createFakeAuth(options.user ?? null);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[options.route ?? "/"]} useTransitions={ROUTER_USES_TRANSITIONS}>
        <AuthProvider client={auth}>
          <ApiProvider client={api}>
            <ToastProvider>
              {ui}
              <LocationProbe />
            </ToastProvider>
          </ApiProvider>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, api, auth, queryClient };
};
