import { zodResolver } from "@hookform/resolvers/zod";
import { Check, CircleCheck, Eye, EyeOff, X } from "lucide-react";
import { useId, useState } from "react";
import type { ReactNode, Ref } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, Outlet, useLocation, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { useAuth } from "../auth/AuthProvider";
import { PASSWORD_RULES, isStrongPassword } from "../auth/passwordPolicy";
import { nextPathFrom, signInHref, signUpHref } from "../auth/redirect";
import { describeAuthError } from "../auth/types";
import { Button } from "../components/Button";
import { InlineError } from "../components/Feedback";
import { CONTROL_CLASS, TextField } from "../components/Field";
import { Wordmark } from "../components/Wordmark";
import { cx } from "../lib/cx";
import { usePageTitle } from "../lib/usePageTitle";

const NAME_MIN_LENGTH = 2;
const NAME_MAX_LENGTH = 60;
const EMAIL_PARAM = "email";

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address."));
const codeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit code from the email.");
const newPasswordSchema = z
  .string()
  .refine(isStrongPassword, "Use a password that meets every rule in the list.");

/** A one-time notice that the next page shows, passed through router state. */
interface NoticeState {
  readonly notice?: string;
}

const noticeFrom = (state: unknown): string | undefined =>
  typeof state === "object" && state !== null && typeof (state as NoticeState).notice === "string"
    ? (state as NoticeState).notice
    : undefined;

export const AuthLayout = () => (
  <div className="min-h-dvh lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
    <div className="flex min-h-dvh flex-col px-6 py-7 sm:px-12 lg:px-16">
      <Wordmark tone="dark" />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
        <Outlet />
      </main>
      <p className="text-sm text-ink-faint">
        <Link to="/" className="underline underline-offset-4 hover:text-ink">
          Back to the recipes
        </Link>
      </p>
    </div>
    <div className="on-dark relative isolate hidden overflow-hidden bg-rail lg:block">
      <img
        src="/images/hands-cooking.jpg"
        alt=""
        className="absolute inset-0 -z-20 size-full object-cover"
      />
      <span aria-hidden="true" className="photo-scrim absolute inset-0 -z-10" />
      <p className="absolute inset-x-12 bottom-12 max-w-[22ch] font-display text-title text-rail-text">
        Everything in its place before the heat goes on.
      </p>
    </div>
  </div>
);

interface AuthHeaderProps {
  readonly title: string;
  readonly lead: ReactNode;
}

const AuthHeader = ({ title, lead }: AuthHeaderProps) => (
  <header className="mb-8">
    <h1 className="text-title">{title}</h1>
    <p className="mt-3 text-ink-soft">{lead}</p>
  </header>
);

const Notice = ({ children }: { readonly children: ReactNode }) => (
  <p role="status" className="mb-6 flex items-start gap-2.5 rounded-control bg-leaf-soft px-4 py-3 text-ink">
    <CircleCheck className="mt-0.5 size-5 shrink-0 text-leaf" aria-hidden="true" />
    <span>{children}</span>
  </p>
);

const TextLink = ({ to, children }: { readonly to: string; readonly children: ReactNode }) => (
  <Link to={to} className="font-semibold text-leaf underline underline-offset-4">
    {children}
  </Link>
);

interface PasswordFieldProps {
  readonly label: string;
  readonly autoComplete: "current-password" | "new-password";
  readonly error?: string;
  readonly describedBy?: string;
  readonly ref?: Ref<HTMLInputElement>;
}

/** A password input with a show and hide control. Spreads react-hook-form's props. */
const PasswordField = ({ label, autoComplete, error, describedBy, ...rest }: PasswordFieldProps) => {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={cx(error && errorId, describedBy) || undefined}
          className={cx(CONTROL_CLASS, "h-11 pr-12")}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-pressed={visible}
          aria-label="Show password"
          className="absolute right-1 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-ink-faint hover:bg-sunken hover:text-ink"
        >
          {visible ? (
            <EyeOff className="size-4.5" aria-hidden="true" />
          ) : (
            <Eye className="size-4.5" aria-hidden="true" />
          )}
        </button>
      </div>
      {error && (
        <p id={errorId} className="text-sm text-chili">
          {error}
        </p>
      )}
    </div>
  );
};

const PasswordRules = ({ id, password }: { readonly id: string; readonly password: string }) => (
  <ul id={id} className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2" aria-label="Password rules">
    {PASSWORD_RULES.map((rule) => {
      const met = rule.test(password);
      return (
        <li key={rule.id} className={cx("flex items-center gap-2", met ? "text-leaf" : "text-ink-faint")}>
          {met ? (
            <Check className="size-4" aria-hidden="true" />
          ) : (
            <X className="size-4 opacity-60" aria-hidden="true" />
          )}
          {rule.label}
          <span className="sr-only">{met ? " (met)" : " (not met yet)"}</span>
        </li>
      );
    })}
  </ul>
);

const withEmail = (path: string, email: string, next: string): string => {
  const params = new URLSearchParams({ [EMAIL_PARAM]: email });
  if (next !== "/") params.set("next", next);
  return `${path}?${params.toString()}`;
};

const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Enter your password."),
});
type SignInValues = z.infer<typeof signInSchema>;

export const SignInPage = () => {
  usePageTitle("Sign in");
  const { status, signIn } = useAuth();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const next = nextPathFrom(params);
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: params.get(EMAIL_PARAM) ?? "", password: "" },
  });

  // Someone who is already signed in has nothing to do here.
  if (status === "signedIn" && !isSubmitting) return <Navigate to={next} replace />;

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setFailure(null);
    try {
      const outcome = await signIn(email, password);
      if (outcome === "confirmationRequired") {
        navigate(withEmail("/confirm", email, next), {
          state: { notice: "Confirm your email first. We sent a code when you created the account." },
        });
        return;
      }
      navigate(next, { replace: true });
    } catch (error) {
      setFailure(describeAuthError(error));
    }
  });

  const notice = noticeFrom(location.state);

  return (
    <>
      <AuthHeader
        title="Sign in"
        lead={
          <>
            New to Mise? <TextLink to={signUpHref(next)}>Create an account</TextLink>
          </>
        }
      />
      {notice && <Notice>{notice}</Notice>}
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-5">
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          error={errors.email?.message}
          {...register("email")}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...register("password")}
        />
        {failure && <InlineError>{failure}</InlineError>}
        <Button type="submit" variant="primary" size="lg" busy={isSubmitting}>
          Sign in
        </Button>
        <p className="text-sm text-ink-soft">
          <TextLink to="/reset-password">Forgot your password?</TextLink>
        </p>
      </form>
    </>
  );
};

const signUpSchema = z.object({
  name: z
    .string()
    .trim()
    .min(NAME_MIN_LENGTH, "Enter the name other cooks will see.")
    .max(NAME_MAX_LENGTH, `Keep the name under ${NAME_MAX_LENGTH + 1} characters.`),
  email: emailSchema,
  password: newPasswordSchema,
});
type SignUpValues = z.infer<typeof signUpSchema>;

export const SignUpPage = () => {
  usePageTitle("Create account");
  const { status, client } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = nextPathFrom(params);
  const rulesId = useId();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<SignUpValues>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { name: "", email: "", password: "" },
  });

  if (status === "signedIn") return <Navigate to={next} replace />;

  const onSubmit = handleSubmit(async ({ name, email, password }) => {
    setFailure(null);
    try {
      await client.signUp({ name, email, password });
      navigate(withEmail("/confirm", email, next));
    } catch (error) {
      setFailure(describeAuthError(error));
    }
  });

  return (
    <>
      <AuthHeader
        title="Create account"
        lead={
          <>
            Already have one? <TextLink to={signInHref(next)}>Sign in</TextLink>
          </>
        }
      />
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-5">
        <TextField
          label="Display name"
          autoComplete="name"
          hint="Shown next to your recipes and comments."
          maxLength={NAME_MAX_LENGTH}
          error={errors.name?.message}
          {...register("name")}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          hint="We send one code to confirm it. No newsletters."
          error={errors.email?.message}
          {...register("email")}
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          describedBy={rulesId}
          error={errors.password?.message}
          {...register("password")}
        />
        <PasswordRules id={rulesId} password={watch("password")} />
        {failure && <InlineError>{failure}</InlineError>}
        <Button type="submit" variant="primary" size="lg" busy={isSubmitting}>
          Create account
        </Button>
      </form>
    </>
  );
};

const confirmSchema = z.object({ email: emailSchema, code: codeSchema });
type ConfirmValues = z.infer<typeof confirmSchema>;

export const ConfirmEmailPage = () => {
  usePageTitle("Confirm your email");
  const { client } = useAuth();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const next = nextPathFrom(params);
  const [failure, setFailure] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  const {
    register,
    handleSubmit,
    getValues,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<ConfirmValues>({
    resolver: zodResolver(confirmSchema),
    defaultValues: { email: params.get(EMAIL_PARAM) ?? "", code: "" },
  });

  const onSubmit = handleSubmit(async ({ email, code }) => {
    setFailure(null);
    try {
      await client.confirmSignUp(email, code);
      navigate(withEmail("/sign-in", email, next), {
        state: { notice: "Email confirmed. Sign in to start cooking." },
      });
    } catch (error) {
      setFailure(describeAuthError(error));
    }
  });

  const resend = async (): Promise<void> => {
    setFailure(null);
    setResent(false);
    if (!(await trigger("email"))) return;
    setResending(true);
    try {
      await client.resendSignUpCode(getValues("email").trim().toLowerCase());
      setResent(true);
    } catch (error) {
      setFailure(describeAuthError(error));
    } finally {
      setResending(false);
    }
  };

  const notice = noticeFrom(location.state);

  return (
    <>
      <AuthHeader
        title="Confirm your email"
        lead="We sent a 6-digit code to your email address. Enter it here to finish the account."
      />
      {notice && <Notice>{notice}</Notice>}
      {resent && <Notice>A new code is on its way. Use the newest email.</Notice>}
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-5">
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          error={errors.email?.message}
          {...register("email")}
        />
        <TextField
          label="Confirmation code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="font-display text-2xl tracking-[0.3em]"
          error={errors.code?.message}
          {...register("code")}
        />
        {failure && <InlineError>{failure}</InlineError>}
        <Button type="submit" variant="primary" size="lg" busy={isSubmitting}>
          Confirm email
        </Button>
        <Button variant="quiet" busy={resending} onClick={() => void resend()}>
          Send a new code
        </Button>
      </form>
    </>
  );
};

const requestResetSchema = z.object({ email: emailSchema });
type RequestResetValues = z.infer<typeof requestResetSchema>;
const finishResetSchema = z.object({ code: codeSchema, password: newPasswordSchema });
type FinishResetValues = z.infer<typeof finishResetSchema>;

const RequestResetForm = ({ onSent }: { readonly onSent: (email: string) => void }) => {
  const { client } = useAuth();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RequestResetValues>({
    resolver: zodResolver(requestResetSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = handleSubmit(async ({ email }) => {
    setFailure(null);
    try {
      await client.requestPasswordReset(email);
      onSent(email);
    } catch (error) {
      setFailure(describeAuthError(error));
    }
  });

  return (
    <>
      <AuthHeader
        title="Reset your password"
        lead="Enter the email of your account. We send a code that lets you choose a new password."
      />
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-5">
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          error={errors.email?.message}
          {...register("email")}
        />
        {failure && <InlineError>{failure}</InlineError>}
        <Button type="submit" variant="primary" size="lg" busy={isSubmitting}>
          Send the code
        </Button>
        <p className="text-sm text-ink-soft">
          <TextLink to="/sign-in">Back to sign in</TextLink>
        </p>
      </form>
    </>
  );
};

const FinishResetForm = ({ email }: { readonly email: string }) => {
  const { client } = useAuth();
  const navigate = useNavigate();
  const rulesId = useId();
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FinishResetValues>({
    resolver: zodResolver(finishResetSchema),
    defaultValues: { code: "", password: "" },
  });

  const onSubmit = handleSubmit(async ({ code, password }) => {
    setFailure(null);
    try {
      await client.confirmPasswordReset(email, code, password);
      navigate(withEmail("/sign-in", email, "/"), {
        state: { notice: "Password changed. Sign in with the new one." },
      });
    } catch (error) {
      setFailure(describeAuthError(error));
    }
  });

  return (
    <>
      <AuthHeader
        title="Choose a new password"
        lead={`If ${email} has an account, a 6-digit code is on its way to it.`}
      />
      <form noValidate onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-5">
        <TextField
          label="Code from the email"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          className="font-display text-2xl tracking-[0.3em]"
          error={errors.code?.message}
          {...register("code")}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          describedBy={rulesId}
          error={errors.password?.message}
          {...register("password")}
        />
        <PasswordRules id={rulesId} password={watch("password")} />
        {failure && <InlineError>{failure}</InlineError>}
        <Button type="submit" variant="primary" size="lg" busy={isSubmitting}>
          Change password
        </Button>
      </form>
    </>
  );
};

export const ResetPasswordPage = () => {
  usePageTitle("Reset your password");
  const [email, setEmail] = useState<string | null>(null);
  return email === null ? <RequestResetForm onSent={setEmail} /> : <FinishResetForm email={email} />;
};
