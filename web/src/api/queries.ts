import {
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { PERSONAL_QUERY_ROOT, useAuth } from "../auth/AuthProvider";
import { isSearchable, toSearchRequest } from "../lib/searchParams";
import type { SearchState } from "../lib/searchParams";
import { useApi } from "./ApiProvider";
import { isApiError } from "./errors";
import type { ApiErrorKind } from "./errors";
import type {
  ListCommentsResponse,
  ListFilters,
  MyRatingResponse,
  Recipe,
  RecipeInput,
  SearchInput,
} from "./types";

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DEFAULT_STALE_MS = MINUTE_MS;
/** Shelves and searches cost an embedding call each. Keep their answers longer. */
const SEARCH_STALE_MS = 10 * MINUTE_MS;
const MAX_RETRIES = 2;
export const COMMENTS_PAGE_SIZE = 10;
export const MY_RECIPES_PAGE_SIZE = 24;

/** A second try can help with these. It cannot help with a 400, 403, or 404. */
const RETRYABLE: readonly ApiErrorKind[] = ["network", "server", "throttled"];

export const shouldRetry = (failureCount: number, error: unknown): boolean =>
  failureCount < MAX_RETRIES && isApiError(error) && RETRYABLE.includes(error.kind);

export const createQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: { staleTime: DEFAULT_STALE_MS, retry: shouldRetry, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });

const RECIPES_ROOT = "recipes";

export const queryKeys = {
  recipes: [RECIPES_ROOT] as const,
  recipe: (recipeId: string) => ["recipe", recipeId] as const,
  list: (pageSize: number, filters: ListFilters = {}) =>
    [RECIPES_ROOT, "list", pageSize, filters] as const,
  cuisines: [RECIPES_ROOT, "cuisines"] as const,
  search: (request: SearchInput) => [RECIPES_ROOT, "search", request] as const,
  comments: (recipeId: string) => ["comments", recipeId] as const,
  personal: [PERSONAL_QUERY_ROOT] as const,
  myRating: (userId: string, recipeId: string) =>
    [PERSONAL_QUERY_ROOT, userId, "rating", recipeId] as const,
  myRecipes: (userId: string) => [PERSONAL_QUERY_ROOT, userId, "recipes"] as const,
};

type Cursor = string | undefined;
// The assertion keeps the union. A plain annotation narrows the constant to `undefined`.
const FIRST_PAGE = undefined as Cursor;

export const useRecipe = (recipeId: string) => {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.recipe(recipeId),
    queryFn: () => api.getRecipe(recipeId),
  });
};

interface ListOptions {
  readonly filters?: ListFilters;
  /** False while another view of the page owns the screen. */
  readonly enabled?: boolean;
}

/**
 * The A to Z list. With filters, a page can hold fewer recipes than
 * `pageSize`, or none, and still have a next page: the API stops reading
 * after a fixed amount of work. The list ends when there is no cursor.
 */
export const useRecipeList = (pageSize: number, { filters = {}, enabled = true }: ListOptions = {}) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: queryKeys.list(pageSize, filters),
    queryFn: ({ pageParam }) =>
      api.listRecipes({
        pageSize,
        ...filters,
        ...(pageParam !== undefined && { cursor: pageParam }),
      }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (lastPage): Cursor => lastPage.nextCursor,
    enabled,
  });
};

/**
 * The cuisines of the catalog with their recipe counts. The key is under the
 * recipes root, so a new, changed, or deleted recipe reads the counts again.
 */
export const useCuisineCounts = () => {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.cuisines,
    queryFn: () => api.listCuisines(),
    select: (data) => data.items,
  });
};

/** Runs only when the state has search words. Each page asks for `topK` results. */
export const useRecipeSearch = (state: SearchState) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: queryKeys.search(toSearchRequest(state)),
    queryFn: ({ pageParam }) => api.searchRecipes(toSearchRequest(state, pageParam)),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (lastPage): Cursor => lastPage.nextCursor,
    enabled: isSearchable(state),
    staleTime: SEARCH_STALE_MS,
  });
};

/** One fixed search, for a home page shelf. */
export const useShelf = (request: SearchInput) => {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.search(request),
    queryFn: () => api.searchRecipes(request),
    staleTime: SEARCH_STALE_MS,
  });
};

export const useComments = (recipeId: string) => {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: queryKeys.comments(recipeId),
    queryFn: ({ pageParam }) =>
      api.listComments(recipeId, {
        pageSize: COMMENTS_PAGE_SIZE,
        ...(pageParam !== undefined && { cursor: pageParam }),
      }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (lastPage): Cursor => lastPage.nextCursor,
  });
};

export const useMyRating = (recipeId: string) => {
  const api = useApi();
  const { user } = useAuth();
  return useQuery({
    queryKey: queryKeys.myRating(user?.userId ?? "", recipeId),
    queryFn: () => api.getMyRating(recipeId),
    enabled: user !== null,
  });
};

export const useMyRecipes = () => {
  const api = useApi();
  const { user } = useAuth();
  return useInfiniteQuery({
    queryKey: queryKeys.myRecipes(user?.userId ?? ""),
    queryFn: ({ pageParam }) =>
      api.listMyRecipes({
        pageSize: MY_RECIPES_PAGE_SIZE,
        ...(pageParam !== undefined && { cursor: pageParam }),
      }),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (lastPage): Cursor => lastPage.nextCursor,
    enabled: user !== null,
  });
};

/** Lists and searches can all show a recipe that just changed. */
const useInvalidateRecipeViews = () => {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.recipes }),
      queryClient.invalidateQueries({ queryKey: queryKeys.personal }),
    ]);
};

export const useCreateRecipe = () => {
  const api = useApi();
  const invalidate = useInvalidateRecipeViews();
  return useMutation({
    mutationFn: (input: RecipeInput) => api.createRecipe(input),
    onSuccess: () => invalidate(),
  });
};

export const useUpdateRecipe = (recipeId: string) => {
  const api = useApi();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateRecipeViews();
  return useMutation({
    mutationFn: (input: RecipeInput) => api.updateRecipe(recipeId, input),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.recipe(recipeId) }),
        invalidate(),
      ]),
  });
};

export const useDeleteRecipe = (recipeId: string) => {
  const api = useApi();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateRecipeViews();
  return useMutation({
    mutationFn: () => api.deleteRecipe(recipeId),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: queryKeys.recipe(recipeId) });
      queryClient.removeQueries({ queryKey: queryKeys.comments(recipeId) });
      return invalidate();
    },
  });
};

export const useRateRecipe = (recipeId: string) => {
  const api = useApi();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (rating: number) => api.rateRecipe(recipeId, rating),
    onSuccess: (result) => {
      // The response carries the new aggregate, so no second request is needed.
      queryClient.setQueryData<Recipe>(queryKeys.recipe(recipeId), (recipe) =>
        recipe
          ? { ...recipe, ratingCount: result.ratingCount, ratingAverage: result.ratingAverage }
          : recipe,
      );
      if (user) {
        queryClient.setQueryData<MyRatingResponse>(queryKeys.myRating(user.userId, recipeId), {
          recipeId,
          rating: result.rating,
        });
      }
      return queryClient.invalidateQueries({ queryKey: queryKeys.recipes });
    },
  });
};

export const useCreateComment = (recipeId: string) => {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => api.createComment(recipeId, body),
    onSuccess: (comment) => {
      // Newest first: the new comment goes to the head of the first page.
      queryClient.setQueryData<InfiniteData<ListCommentsResponse, Cursor>>(
        queryKeys.comments(recipeId),
        (data) => {
          const [first, ...rest] = data?.pages ?? [];
          if (!data || !first) return data;
          return { ...data, pages: [{ ...first, items: [comment, ...first.items] }, ...rest] };
        },
      );
    },
  });
};

export const useDeleteComment = (recipeId: string) => {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (commentId: string) => api.deleteComment(recipeId, commentId),
    onSuccess: (_result, commentId) => {
      queryClient.setQueryData<InfiniteData<ListCommentsResponse, Cursor>>(
        queryKeys.comments(recipeId),
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              items: page.items.filter((comment) => comment.commentId !== commentId),
            })),
          },
      );
    },
  });
};
