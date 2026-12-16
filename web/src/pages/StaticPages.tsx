import { ButtonLink } from "../components/Button";
import { PHOTO_CREDITS } from "../lib/photoCredits";
import { usePageTitle } from "../lib/usePageTitle";

export const NotFoundPage = () => {
  usePageTitle("Page not found");
  return (
    <div className="flex min-h-[55vh] flex-col items-start justify-center gap-5">
      <p className="font-display text-display leading-none text-lamp-deep" aria-hidden="true">
        404
      </p>
      <h1 className="text-title">This page is not on the menu</h1>
      <p className="max-w-[52ch] text-lead text-ink-soft">
        The address may be mistyped, or the page was removed. The catalog is still here.
      </p>
      <div className="flex flex-wrap gap-3">
        <ButtonLink to="/" variant="primary">
          Go to the home page
        </ButtonLink>
        <ButtonLink to="/recipes" variant="outline">
          Browse all recipes
        </ButtonLink>
      </div>
    </div>
  );
};

export const CreditsPage = () => {
  usePageTitle("Photo credits");
  return (
    <div className="max-w-5xl pt-2 lg:pt-0">
      <h1 className="text-title lg:text-display">Photo credits</h1>
      <p className="mt-4 max-w-[64ch] text-lead text-ink-soft">
        The covers that stand in for recipes with no photo, and the photos on the home and sign-in
        pages, come from Pexels and Unsplash. Both licences allow free use. We name each
        photographer here because the work is theirs.
      </p>
      <ul className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2">
        {PHOTO_CREDITS.map((credit) => (
          <li key={credit.file} className="flex gap-4">
            <img
              src={`/images/${credit.file}`}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-20 shrink-0 rounded-control object-cover"
            />
            <div className="min-w-0">
              <p className="font-semibold text-ink">{credit.subject}</p>
              <p className="text-ink-soft">Photo by {credit.photographer}</p>
              <a
                href={credit.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-leaf underline underline-offset-4"
              >
                {credit.licence}
                <span className="sr-only"> (opens the source in a new tab)</span>
              </a>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};
