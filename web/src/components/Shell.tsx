import { BookOpen, House, LogOut, Menu, NotebookPen, Plus, Search, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { signInHref, signUpHref } from "../auth/redirect";
import { cx } from "../lib/cx";
import { searchHref } from "../lib/searchParams";
import { Button, ButtonLink } from "./Button";
import { Wordmark } from "./Wordmark";

interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** True when only the exact path counts as active. */
  readonly end: boolean;
}

const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "Home", icon: House, end: true },
  { to: "/recipes", label: "Recipes", icon: BookOpen, end: true },
  { to: "/me/recipes", label: "My recipes", icon: NotebookPen, end: true },
  { to: "/recipes/new", label: "Add a recipe", icon: Plus, end: true },
];

interface Craving {
  readonly label: string;
  readonly href: string;
}

const WEEKNIGHT_MAX_COOK_MINUTES = 30;

export const RAIL_CRAVINGS: readonly Craving[] = [
  { label: "Smoky, with chicken", href: searchHref({ q: "something smoky with chicken" }) },
  { label: "A soup for a cold night", href: searchHref({ q: "a warming soup for a cold night" }) },
  { label: "Crisp and vegetarian", href: searchHref({ q: "crisp fresh vegetarian dish" }) },
  {
    label: "Noodles, fast",
    href: searchHref({ q: "noodles", maxCook: WEEKNIGHT_MAX_COOK_MINUTES }),
  },
];

const initialOf = (name: string): string => name.trim().charAt(0).toUpperCase() || "?";

const AccountBlock = ({ onNavigate }: { readonly onNavigate?: () => void }) => {
  const { status, user, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const here = `${location.pathname}${location.search}`;

  if (status === "loading") return <div className="h-24" aria-hidden="true" />;

  if (!user) {
    return (
      <div className="flex flex-col gap-2.5">
        <p className="text-sm text-rail-muted">Sign in to add recipes, rate, and comment.</p>
        <ButtonLink to={signUpHref(here)} variant="lamp" onClick={onNavigate}>
          Create account
        </ButtonLink>
        <ButtonLink to={signInHref(here)} variant="outline-dark" onClick={onNavigate}>
          Sign in
        </ButtonLink>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-lamp font-display text-lg text-ink"
        >
          {initialOf(user.name)}
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold text-rail-text">{user.name}</p>
          <p className="truncate text-sm text-rail-muted">{user.email}</p>
        </div>
      </div>
      <Button
        variant="outline-dark"
        size="sm"
        onClick={() => {
          void signOut().then(() => {
            onNavigate?.();
            navigate("/");
          });
        }}
      >
        <LogOut className="size-4" aria-hidden="true" />
        Sign out
      </Button>
    </div>
  );
};

/** The rail's content. The desktop rail and the mobile drawer both show it. */
const RailContent = ({ onNavigate }: { readonly onNavigate?: () => void }) => {
  // The rail and the drawer can be in the page together, so the id is not fixed.
  const cravingsId = useId();
  return (
    <div className="on-dark flex h-full flex-col gap-8 overflow-y-auto px-5 py-7">
      <div className="px-2">
        <Wordmark />
        <p className="mt-2 text-sm text-rail-muted">Everything in its place.</p>
      </div>

      <nav aria-label="Main">
        <ul className="flex flex-col gap-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cx(
                    "flex items-center gap-3 rounded-control px-3 py-2.5 font-medium transition-colors duration-150",
                    isActive
                      ? "bg-rail-raised text-rail-text"
                      : "text-rail-muted hover:bg-rail-raised/60 hover:text-rail-text",
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon className={cx("size-5", isActive && "text-lamp")} aria-hidden="true" />
                    {label}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-labelledby={cravingsId}>
        <h2
          id={cravingsId}
          className="px-3 font-sans text-sm font-semibold tracking-normal text-rail-muted"
        >
          Search by craving
        </h2>
        <ul className="mt-2 flex flex-col">
          {RAIL_CRAVINGS.map(({ label, href }) => (
            <li key={href}>
              <Link
                to={href}
                onClick={onNavigate}
                className="block rounded-control px-3 py-1.5 font-display text-lg text-rail-text/90 transition-colors duration-150 hover:text-lamp"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-auto border-t border-rail-line px-2 pt-6">
        <AccountBlock onNavigate={onNavigate} />
      </div>
    </div>
  );
};

const QuickSearch = () => {
  const navigate = useNavigate();
  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    if (q === "") return;
    navigate(searchHref({ q }));
    event.currentTarget.reset();
  };
  return (
    <form role="search" onSubmit={onSubmit} className="relative w-full max-w-md">
      <label htmlFor="quick-search" className="sr-only">
        Describe what you want to cook
      </label>
      <Search
        className="pointer-events-none absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-ink-faint"
        aria-hidden="true"
      />
      <input
        id="quick-search"
        name="q"
        type="search"
        autoComplete="off"
        placeholder="Describe what you want to cook"
        className="h-11 w-full rounded-full border border-line bg-surface pl-11 pr-4 text-ink placeholder:text-ink-faint hover:border-line-strong"
      />
    </form>
  );
};

/** Pages that own a large search field do not repeat it in the top bar. */
const PAGES_WITH_OWN_SEARCH = new Set(["/", "/recipes"]);

const TopBar = ({ onOpenMenu }: { readonly onOpenMenu: () => void }) => {
  const { user, status } = useAuth();
  const location = useLocation();
  const showSearch = !PAGES_WITH_OWN_SEARCH.has(location.pathname);
  const here = `${location.pathname}${location.search}`;

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line/70 bg-paper/90 px-4 backdrop-blur-md sm:px-6 lg:h-20 lg:border-b-0 lg:px-10">
      <button
        type="button"
        onClick={onOpenMenu}
        aria-label="Open menu"
        className="-ml-2 flex size-11 items-center justify-center rounded-full text-ink hover:bg-sunken lg:hidden"
      >
        <Menu className="size-6" aria-hidden="true" />
      </button>
      <Wordmark tone="dark" className="text-[1.75rem] lg:hidden" />

      <div className="hidden flex-1 lg:block">{showSearch && <QuickSearch />}</div>

      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        {showSearch && (
          <Link
            to="/recipes"
            aria-label="Search recipes"
            className="flex size-11 items-center justify-center rounded-full text-ink hover:bg-sunken lg:hidden"
          >
            <Search className="size-5" aria-hidden="true" />
          </Link>
        )}
        {status === "signedOut" && (
          <ButtonLink to={signInHref(here)} variant="quiet" size="sm" className="hidden sm:inline-flex">
            Sign in
          </ButtonLink>
        )}
        <ButtonLink to="/recipes/new" variant={user ? "primary" : "outline"} size="sm">
          <Plus className="size-4" aria-hidden="true" />
          Add a recipe
        </ButtonLink>
      </div>
    </header>
  );
};

const MobileDrawer = ({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label="Menu"
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === ref.current) onClose();
      }}
      className="m-0 h-dvh max-h-dvh w-[min(20rem,86vw)] max-w-none bg-rail p-0 text-rail-text lg:hidden"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close menu"
        className="on-dark absolute right-3 top-5 flex size-11 items-center justify-center rounded-full text-rail-text hover:bg-rail-raised"
      >
        <X className="size-6" aria-hidden="true" />
      </button>
      {open && <RailContent onNavigate={onClose} />}
    </dialog>
  );
};

const Footer = () => (
  <footer className="mt-20 border-t border-line px-4 py-8 text-sm text-ink-faint sm:px-6 lg:px-10">
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
      <p>Mise is a community recipe catalog. Cook from it, add to it.</p>
      <nav aria-label="Footer">
        <ul className="flex flex-wrap gap-x-6 gap-y-2">
          <li>
            <Link to="/recipes" className="underline-offset-4 hover:text-ink hover:underline">
              All recipes
            </Link>
          </li>
          <li>
            <Link to="/credits" className="underline-offset-4 hover:text-ink hover:underline">
              Photo credits
            </Link>
          </li>
        </ul>
      </nav>
    </div>
  </footer>
);

/** A new page starts at its top, like a full page load would. */
const useScrollToTopOnNavigate = (): void => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
};

export const Shell = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  useScrollToTopOnNavigate();

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[17.5rem_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:left-4 focus-visible:top-4 focus-visible:z-50 focus-visible:rounded-full focus-visible:bg-lamp focus-visible:px-4 focus-visible:py-2 focus-visible:font-semibold focus-visible:text-ink"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh bg-rail text-rail-text lg:block">
        <RailContent />
      </aside>
      <div className="flex min-h-dvh min-w-0 flex-col">
        <TopBar onOpenMenu={() => setMenuOpen(true)} />
        <main id="main" tabIndex={-1} className="flex-1 px-4 pt-4 outline-none sm:px-6 lg:px-10 lg:pt-3">
          <Outlet />
        </main>
        <Footer />
      </div>
      <MobileDrawer open={menuOpen} onClose={() => setMenuOpen(false)} />
    </div>
  );
};
