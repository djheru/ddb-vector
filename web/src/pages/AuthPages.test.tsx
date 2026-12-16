import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { createAuthError } from "../auth/types";
import { ADA, createFakeAuth, currentLocation, renderWithApp } from "../test/utils";
import type { FakeAuth } from "../test/utils";
import {
  AuthLayout,
  ConfirmEmailPage,
  ResetPasswordPage,
  SignInPage,
  SignUpPage,
} from "./AuthPages";

const PASSWORD = "Simmer!2026";

const routes = (
  <Routes>
    <Route element={<AuthLayout />}>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/sign-up" element={<SignUpPage />} />
      <Route path="/confirm" element={<ConfirmEmailPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
    </Route>
    <Route path="*" element={<p>Somewhere in the app</p>} />
  </Routes>
);

const open = (route: string, auth: FakeAuth = createFakeAuth()) => {
  const view = renderWithApp(routes, { route, auth });
  return { ...view, user: userEvent.setup() };
};

/** A fake whose sign-in also makes the session readable, as Cognito does. */
const authThatSignsIn = (): FakeAuth => {
  const auth = createFakeAuth();
  auth.signIn.mockImplementation(async () => {
    auth.currentUser.mockResolvedValue(ADA);
    return "signedIn";
  });
  return auth;
};

describe("sign in", () => {
  it("signs in and goes to the home page", async () => {
    const auth = authThatSignsIn();
    const { user } = open("/sign-in", auth);

    await user.type(screen.getByLabelText("Email"), "  Ada@Example.com ");
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Somewhere in the app")).toBeInTheDocument();
    expect(auth.signIn).toHaveBeenCalledExactlyOnceWith("ada@example.com", PASSWORD);
    expect(currentLocation()).toBe("/");
  });

  it("returns to the page that asked for the sign-in", async () => {
    const { user } = open("/sign-in?next=%2Frecipes%2Fnew", authThatSignsIn());

    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(currentLocation()).toBe("/recipes/new"));
  });

  it("does not follow a return address on another site", async () => {
    const { user } = open("/sign-in?next=https%3A%2F%2Fevil.example%2F", authThatSignsIn());

    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(currentLocation()).toBe("/"));
  });

  it("explains wrong credentials and keeps the person on the page", async () => {
    const auth = createFakeAuth();
    auth.signIn.mockRejectedValue(createAuthError("invalid_credentials"));
    const { user } = open("/sign-in", auth);

    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That email and password do not match an account.");
    expect(currentLocation()).toBe("/sign-in");
  });

  it("checks the fields before it calls the identity provider", async () => {
    const auth = createFakeAuth();
    const { user } = open("/sign-in", auth);

    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Enter your password.")).toBeInTheDocument();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it("sends an unconfirmed account to the code page, with the email and the return address", async () => {
    const auth = createFakeAuth();
    auth.signIn.mockResolvedValue("confirmationRequired");
    const { user } = open("/sign-in?next=%2Fme%2Frecipes", auth);

    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Confirm your email" })).toBeInTheDocument();
    expect(currentLocation()).toBe("/confirm?email=ada%40example.com&next=%2Fme%2Frecipes");
    expect(screen.getByLabelText("Email")).toHaveValue(ADA.email);
    expect(screen.getByText(/Confirm your email first\./)).toBeInTheDocument();
  });

  it("shows and hides the password", async () => {
    const { user } = open("/sign-in");
    const field = screen.getByLabelText("Password");
    expect(field).toHaveAttribute("type", "password");

    await user.click(screen.getByRole("button", { name: "Show password" }));

    expect(field).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Show password" })).toHaveAttribute("aria-pressed", "true");
  });

  it("sends a person who is already signed in straight on", async () => {
    open("/sign-in?next=%2Fme%2Frecipes", createFakeAuth(ADA));
    await waitFor(() => expect(currentLocation()).toBe("/me/recipes"));
  });

  it("links to account creation and to the password reset", () => {
    open("/sign-in?next=%2Frecipes%2Fnew");
    expect(screen.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      "/sign-up?next=%2Frecipes%2Fnew",
    );
    expect(screen.getByRole("link", { name: "Forgot your password?" })).toHaveAttribute("href", "/reset-password");
  });
});

describe("create account", () => {
  it("creates the account, then asks for the emailed code", async () => {
    const auth = createFakeAuth();
    const { user } = open("/sign-up?next=%2Frecipes%2Fnew", auth);

    await user.type(screen.getByLabelText("Display name"), " Ada Okafor ");
    await user.type(screen.getByLabelText("Email"), "ADA@example.com");
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("heading", { name: "Confirm your email" })).toBeInTheDocument();
    expect(auth.signUp).toHaveBeenCalledExactlyOnceWith({
      name: "Ada Okafor",
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect(currentLocation()).toBe("/confirm?email=ada%40example.com&next=%2Frecipes%2Fnew");
  });

  it("ticks each password rule as it is met", async () => {
    const { user } = open("/sign-up");
    const rules = screen.getByRole("list", { name: "Password rules" });
    expect(rules).toHaveTextContent("At least 8 characters (not met yet)");

    await user.type(screen.getByLabelText("Password"), "Simmer");

    expect(rules).toHaveTextContent("A lowercase letter (met)");
    expect(rules).toHaveTextContent("An uppercase letter (met)");
    expect(rules).toHaveTextContent("A number (not met yet)");
    expect(rules).toHaveTextContent("A symbol (not met yet)");
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(/At least 8 characters/);
  });

  it("refuses a weak password before it calls the identity provider", async () => {
    const auth = createFakeAuth();
    const { user } = open("/sign-up", auth);

    await user.type(screen.getByLabelText("Display name"), "Ada");
    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.type(screen.getByLabelText("Password"), "simmer");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("Use a password that meets every rule in the list.")).toBeInTheDocument();
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("explains an email that already has an account", async () => {
    const auth = createFakeAuth();
    auth.signUp.mockRejectedValue(createAuthError("account_exists"));
    const { user } = open("/sign-up", auth);

    await user.type(screen.getByLabelText("Display name"), "Ada");
    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("An account with this email already exists.");
    expect(currentLocation()).toBe("/sign-up");
  });
});

describe("confirm email", () => {
  it("confirms the code, then offers the sign-in with the email filled in", async () => {
    const auth = createFakeAuth();
    const { user } = open("/confirm?email=ada%40example.com&next=%2Frecipes%2Fnew", auth);

    await user.type(screen.getByLabelText("Confirmation code"), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm email" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(auth.confirmSignUp).toHaveBeenCalledExactlyOnceWith("ada@example.com", "123456");
    expect(currentLocation()).toBe("/sign-in?email=ada%40example.com&next=%2Frecipes%2Fnew");
    expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
    expect(screen.getByText(/^Email confirmed\./)).toBeInTheDocument();
  });

  it("accepts only a 6-digit code", async () => {
    const auth = createFakeAuth();
    const { user } = open("/confirm?email=ada%40example.com", auth);

    await user.type(screen.getByLabelText("Confirmation code"), "12ab");
    await user.click(screen.getByRole("button", { name: "Confirm email" }));

    expect(await screen.findByText("Enter the 6-digit code from the email.")).toBeInTheDocument();
    expect(auth.confirmSignUp).not.toHaveBeenCalled();
  });

  it("explains a wrong code", async () => {
    const auth = createFakeAuth();
    auth.confirmSignUp.mockRejectedValue(createAuthError("wrong_code"));
    const { user } = open("/confirm?email=ada%40example.com", auth);

    await user.type(screen.getByLabelText("Confirmation code"), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm email" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That code is not correct.");
  });

  it("sends a new code", async () => {
    const auth = createFakeAuth();
    const { user } = open("/confirm?email=ada%40example.com", auth);

    await user.click(screen.getByRole("button", { name: "Send a new code" }));

    expect(await screen.findByText(/A new code is on its way\./)).toBeInTheDocument();
    expect(auth.resendSignUpCode).toHaveBeenCalledExactlyOnceWith("ada@example.com");
  });

  it("needs an email before it can send a new code", async () => {
    const auth = createFakeAuth();
    const { user } = open("/confirm", auth);

    await user.click(screen.getByRole("button", { name: "Send a new code" }));

    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(auth.resendSignUpCode).not.toHaveBeenCalled();
  });
});

describe("reset password", () => {
  it("asks for the code and the new password after the email step", async () => {
    const auth = createFakeAuth();
    const { user } = open("/reset-password", auth);

    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.click(screen.getByRole("button", { name: "Send the code" }));

    expect(await screen.findByRole("heading", { name: "Choose a new password" })).toBeInTheDocument();
    expect(auth.requestPasswordReset).toHaveBeenCalledExactlyOnceWith(ADA.email);
    // The text does not say whether the address has an account.
    expect(screen.getByText(/^If ada@example\.com has an account/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Code from the email"), "654321");
    await user.type(screen.getByLabelText("New password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(auth.confirmPasswordReset).toHaveBeenCalledExactlyOnceWith(ADA.email, "654321", PASSWORD);
    expect(screen.getByText(/^Password changed\./)).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue(ADA.email);
  });

  it("refuses a weak new password", async () => {
    const auth = createFakeAuth();
    const { user } = open("/reset-password", auth);
    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.click(screen.getByRole("button", { name: "Send the code" }));

    await user.type(await screen.findByLabelText("Code from the email"), "654321");
    await user.type(screen.getByLabelText("New password"), "password");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByText("Use a password that meets every rule in the list.")).toBeInTheDocument();
    expect(auth.confirmPasswordReset).not.toHaveBeenCalled();
  });

  it("explains an expired code", async () => {
    const auth = createFakeAuth();
    auth.confirmPasswordReset.mockRejectedValue(createAuthError("expired_code"));
    const { user } = open("/reset-password", auth);
    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.click(screen.getByRole("button", { name: "Send the code" }));

    await user.type(await screen.findByLabelText("Code from the email"), "654321");
    await user.type(screen.getByLabelText("New password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That code expired. Request a new one.");
  });

  it("explains throttling on the email step", async () => {
    const auth = createFakeAuth();
    auth.requestPasswordReset.mockRejectedValue(createAuthError("too_many_attempts"));
    const { user } = open("/reset-password", auth);

    await user.type(screen.getByLabelText("Email"), ADA.email);
    await user.click(screen.getByRole("button", { name: "Send the code" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
  });
});
