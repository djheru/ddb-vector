import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { ADA, createFakeAuth, currentLocation, renderWithApp } from "../test/utils";
import { PERSONAL_QUERY_ROOT, useAuth } from "./AuthProvider";
import { RequireAuth } from "./RequireAuth";

const Status = () => {
  const { status, user, signIn, signOut } = useAuth();
  return (
    <div>
      <p>
        {status}:{user?.name ?? "nobody"}
      </p>
      <button type="button" onClick={() => void signIn(ADA.email, "pw")}>
        in
      </button>
      <button type="button" onClick={() => void signOut()}>
        out
      </button>
    </div>
  );
};

describe("AuthProvider", () => {
  it("starts in the loading state, then reports the signed-in person", async () => {
    renderWithApp(<Status />, { user: ADA });
    expect(screen.getByText("loading:nobody")).toBeInTheDocument();
    expect(await screen.findByText("signedIn:Ada Okafor")).toBeInTheDocument();
  });

  it("reports signed out when there is no session", async () => {
    renderWithApp(<Status />);
    expect(await screen.findByText("signedOut:nobody")).toBeInTheDocument();
  });

  it("treats a session that cannot be read as signed out", async () => {
    const auth = createFakeAuth();
    auth.currentUser.mockRejectedValue(new Error("storage is blocked"));
    renderWithApp(<Status />, { auth });
    expect(await screen.findByText("signedOut:nobody")).toBeInTheDocument();
  });

  it("reads the session again after a sign-in", async () => {
    const auth = createFakeAuth();
    auth.signIn.mockImplementation(async () => {
      auth.currentUser.mockResolvedValue(ADA);
      return "signedIn";
    });
    renderWithApp(<Status />, { auth });
    await screen.findByText("signedOut:nobody");

    await userEvent.click(screen.getByRole("button", { name: "in" }));

    expect(await screen.findByText("signedIn:Ada Okafor")).toBeInTheDocument();
  });

  it("stays signed out when the account still needs its code", async () => {
    const auth = createFakeAuth();
    auth.signIn.mockResolvedValue("confirmationRequired");
    renderWithApp(<Status />, { auth });
    await screen.findByText("signedOut:nobody");

    await userEvent.click(screen.getByRole("button", { name: "in" }));

    await waitFor(() => expect(auth.signIn).toHaveBeenCalled());
    expect(screen.getByText("signedOut:nobody")).toBeInTheDocument();
  });

  it("removes the person's cached data on sign-out", async () => {
    const { queryClient, auth } = renderWithApp(<Status />, { user: ADA });
    await screen.findByText("signedIn:Ada Okafor");
    queryClient.setQueryData([PERSONAL_QUERY_ROOT, ADA.userId, "recipes"], { items: [] });
    queryClient.setQueryData(["recipes", "list", 24], { items: [] });

    await userEvent.click(screen.getByRole("button", { name: "out" }));

    expect(await screen.findByText("signedOut:nobody")).toBeInTheDocument();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(queryClient.getQueryData([PERSONAL_QUERY_ROOT, ADA.userId, "recipes"])).toBeUndefined();
    expect(queryClient.getQueryData(["recipes", "list", 24])).toEqual({ items: [] });
  });
});

describe("RequireAuth", () => {
  const routes = (
    <Routes>
      <Route
        path="/recipes/new"
        element={
          <RequireAuth>
            <p>The editor</p>
          </RequireAuth>
        }
      />
      <Route path="/sign-in" element={<p>The sign-in page</p>} />
    </Routes>
  );

  it("shows the page to a signed-in person", async () => {
    renderWithApp(routes, { route: "/recipes/new", user: ADA });
    expect(await screen.findByText("The editor")).toBeInTheDocument();
  });

  it("sends a signed-out visitor to sign in, and remembers where they were going", async () => {
    renderWithApp(routes, { route: "/recipes/new?from=home" });
    expect(await screen.findByText("The sign-in page")).toBeInTheDocument();
    expect(currentLocation()).toBe("/sign-in?next=%2Frecipes%2Fnew%3Ffrom%3Dhome");
  });

  it("shows a progress message, not the page, while the session is checked", () => {
    renderWithApp(routes, { route: "/recipes/new", user: ADA });
    expect(screen.queryByText("The editor")).not.toBeInTheDocument();
    expect(screen.getByText("Checking your session")).toBeInTheDocument();
  });
});
