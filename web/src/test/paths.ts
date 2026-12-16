import path from "node:path";

/**
 * Vitest runs from the `web/` folder. In the jsdom environment
 * `import.meta.url` is not a file address, so paths start from the working
 * directory.
 */
export const PUBLIC_DIR = path.resolve(process.cwd(), "public");

/** "/images/x.jpg", as the app writes it, to the file on disk. */
export const publicFile = (urlPath: string): string => path.join(PUBLIC_DIR, urlPath);
