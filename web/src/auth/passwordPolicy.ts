/** Mirrors the user pool password policy. Cognito is still the judge. */
export const PASSWORD_MIN_LENGTH = 8;

export interface PasswordRule {
  readonly id: "length" | "lower" | "upper" | "digit" | "symbol";
  readonly label: string;
  readonly test: (password: string) => boolean;
}

export const PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: "length",
    label: `At least ${PASSWORD_MIN_LENGTH} characters`,
    test: (password) => password.length >= PASSWORD_MIN_LENGTH,
  },
  { id: "lower", label: "A lowercase letter", test: (password) => /[a-z]/.test(password) },
  { id: "upper", label: "An uppercase letter", test: (password) => /[A-Z]/.test(password) },
  { id: "digit", label: "A number", test: (password) => /\d/.test(password) },
  { id: "symbol", label: "A symbol", test: (password) => /[^A-Za-z0-9\s]/.test(password) },
];

export const isStrongPassword = (password: string): boolean =>
  PASSWORD_RULES.every((rule) => rule.test(password));
