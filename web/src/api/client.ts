import { createApiError, fallbackMessage, kindForStatus } from "./errors";
import type {
  Comment,
  ListCommentsResponse,
  ListRecipesResponse,
  MessageResponse,
  MyRatingResponse,
  PageParams,
  RatingResponse,
  Recipe,
  RecipeAck,
  RecipeInput,
  SearchInput,
  SearchResponse,
  UploadContentType,
  UploadTicket,
} from "./types";

export interface ApiClientOptions {
  /** Base URL with no trailing slash. */
  readonly baseUrl: string;
  /** Returns the Cognito ID token, or null when nobody is signed in. */
  readonly getIdToken: () => Promise<string | null>;
  readonly fetchFn?: typeof fetch;
}

export interface ApiClient {
  listRecipes(params?: PageParams): Promise<ListRecipesResponse>;
  getRecipe(recipeId: string): Promise<Recipe>;
  searchRecipes(input: SearchInput): Promise<SearchResponse>;
  listComments(recipeId: string, params?: PageParams): Promise<ListCommentsResponse>;
  createRecipe(input: RecipeInput): Promise<RecipeAck>;
  updateRecipe(recipeId: string, input: RecipeInput): Promise<RecipeAck>;
  deleteRecipe(recipeId: string): Promise<MessageResponse>;
  createComment(recipeId: string, body: string): Promise<Comment>;
  deleteComment(recipeId: string, commentId: string): Promise<MessageResponse>;
  getMyRating(recipeId: string): Promise<MyRatingResponse>;
  rateRecipe(recipeId: string, rating: number): Promise<RatingResponse>;
  createUpload(contentType: UploadContentType): Promise<UploadTicket>;
  listMyRecipes(params?: PageParams): Promise<ListRecipesResponse>;
}

type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

interface RequestOptions {
  readonly query?: PageParams;
  readonly body?: unknown;
  /** True for operations behind the Cognito authorizer. */
  readonly auth?: boolean;
}

const STATUS_UNAUTHORIZED = 401;

const parseJson = (text: string): unknown => {
  if (text === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/** Lambda errors are `{ error }`. Gateway errors are `{ message }`. */
const messageFromPayload = (payload: unknown): string | undefined => {
  if (typeof payload !== "object" || payload === null) return undefined;
  const record = payload as Record<string, unknown>;
  if (typeof record.error === "string") return record.error;
  if (typeof record.message === "string") return record.message;
  return undefined;
};

const toQueryString = (query: PageParams | undefined): string => {
  if (!query) return "";
  const params = new URLSearchParams();
  if (query.pageSize !== undefined) params.set("pageSize", String(query.pageSize));
  if (query.cursor !== undefined) params.set("cursor", query.cursor);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
};

export const createApiClient = (options: ApiClientOptions): ApiClient => {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetchFn: typeof fetch = options.fetchFn ?? ((input, init) => fetch(input, init));

  const request = async <T>(
    method: HttpMethod,
    path: string,
    { query, body, auth = false }: RequestOptions = {},
  ): Promise<T> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    // Public operations never carry the token.
    if (auth) {
      const token = await options.getIdToken();
      if (!token) {
        throw createApiError("unauthorized", STATUS_UNAUTHORIZED, fallbackMessage("unauthorized"));
      }
      headers.Authorization = token;
    }

    let response: Response;
    try {
      response = await fetchFn(`${baseUrl}${path}${toQueryString(query)}`, {
        method,
        headers,
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    } catch {
      throw createApiError("network", 0, fallbackMessage("network"));
    }

    const payload = parseJson(await response.text());
    if (!response.ok) {
      const kind = kindForStatus(response.status);
      throw createApiError(kind, response.status, messageFromPayload(payload) ?? fallbackMessage(kind));
    }
    return payload as T;
  };

  const recipePath = (recipeId: string): string => `/recipes/${encodeURIComponent(recipeId)}`;

  return {
    listRecipes: (params) => request("GET", "/recipes", { query: params }),
    getRecipe: (recipeId) => request("GET", recipePath(recipeId)),
    searchRecipes: (input) => request("POST", "/recipes/search", { body: input }),
    listComments: (recipeId, params) =>
      request("GET", `${recipePath(recipeId)}/comments`, { query: params }),
    createRecipe: (input) => request("POST", "/recipes", { body: input, auth: true }),
    updateRecipe: (recipeId, input) =>
      request("PUT", recipePath(recipeId), { body: input, auth: true }),
    deleteRecipe: (recipeId) => request("DELETE", recipePath(recipeId), { auth: true }),
    createComment: (recipeId, body) =>
      request("POST", `${recipePath(recipeId)}/comments`, { body: { body }, auth: true }),
    deleteComment: (recipeId, commentId) =>
      request("DELETE", `${recipePath(recipeId)}/comments/${encodeURIComponent(commentId)}`, {
        auth: true,
      }),
    getMyRating: (recipeId) => request("GET", `${recipePath(recipeId)}/rating`, { auth: true }),
    rateRecipe: (recipeId, rating) =>
      request("PUT", `${recipePath(recipeId)}/rating`, { body: { rating }, auth: true }),
    createUpload: (contentType) =>
      request("POST", "/uploads", { body: { contentType }, auth: true }),
    listMyRecipes: (params) => request("GET", "/me/recipes", { query: params, auth: true }),
  };
};
