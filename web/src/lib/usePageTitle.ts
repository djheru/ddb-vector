import { useEffect } from "react";

const SITE_NAME = "Mise";
const HOME_TITLE = "Mise - recipes for what you are craving";

/** Sets the browser tab title. Pass null on the home page. */
export const usePageTitle = (title: string | null): void => {
  useEffect(() => {
    document.title = title === null ? HOME_TITLE : `${title} | ${SITE_NAME}`;
  }, [title]);
};
