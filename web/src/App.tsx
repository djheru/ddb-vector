import { Route, Routes } from "react-router";
import { RequireAuth } from "./auth/RequireAuth";
import { Shell } from "./components/Shell";
import {
  AuthLayout,
  ConfirmEmailPage,
  ResetPasswordPage,
  SignInPage,
  SignUpPage,
} from "./pages/AuthPages";
import { HomePage } from "./pages/HomePage";
import { MyRecipesPage } from "./pages/MyRecipesPage";
import { RecipeDetailPage } from "./pages/RecipeDetailPage";
import { RecipeEditPage, RecipeNewPage } from "./pages/RecipeEditorPages";
import { RecipesPage } from "./pages/RecipesPage";
import { CreditsPage, NotFoundPage } from "./pages/StaticPages";

export const App = () => (
  <Routes>
    <Route element={<Shell />}>
      <Route index element={<HomePage />} />
      <Route path="recipes" element={<RecipesPage />} />
      <Route
        path="recipes/new"
        element={
          <RequireAuth>
            <RecipeNewPage />
          </RequireAuth>
        }
      />
      <Route path="recipes/:recipeId" element={<RecipeDetailPage />} />
      <Route
        path="recipes/:recipeId/edit"
        element={
          <RequireAuth>
            <RecipeEditPage />
          </RequireAuth>
        }
      />
      <Route
        path="me/recipes"
        element={
          <RequireAuth>
            <MyRecipesPage />
          </RequireAuth>
        }
      />
      <Route path="credits" element={<CreditsPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Route>
    <Route element={<AuthLayout />}>
      <Route path="sign-in" element={<SignInPage />} />
      <Route path="sign-up" element={<SignUpPage />} />
      <Route path="confirm" element={<ConfirmEmailPage />} />
      <Route path="reset-password" element={<ResetPasswordPage />} />
    </Route>
  </Routes>
);
