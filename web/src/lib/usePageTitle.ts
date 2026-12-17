import { useEffect } from "react";

const SITE_NAME = "Previa";
/** The same text as the `<title>` of index.html, which the browser shows first. */
export const HOME_TITLE = `${SITE_NAME} - recipes for what you are craving`;

/** Sets the browser tab title. Pass null on the home page. */
export const usePageTitle = (title: string | null): void => {
  useEffect(() => {
    document.title = title === null ? HOME_TITLE : `${title} | ${SITE_NAME}`;
  }, [title]);
};
