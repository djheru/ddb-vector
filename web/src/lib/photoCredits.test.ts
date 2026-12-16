import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { publicFile } from "../test/paths";
import { PHOTO_CREDITS } from "./photoCredits";

const IMAGES_DIR = publicFile("/images");
const ROW = /^\|\s*`([^`]+)`\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*<([^>]+)>\s*\|\s*(.+?)\s*\|$/;

/** The table rows of CREDITS.md, which the image fetch step wrote. */
const creditsFromMarkdown = () =>
  readFileSync(path.join(IMAGES_DIR, "CREDITS.md"), "utf8")
    .split("\n")
    .map((line) => ROW.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(([, file, subject, photographer, sourceUrl, licence]) => ({
      file,
      subject,
      photographer,
      sourceUrl,
      licence,
    }));

describe("photo credits", () => {
  it("lists the same credits as public/images/CREDITS.md", () => {
    const fromMarkdown = creditsFromMarkdown();
    expect(fromMarkdown.length).toBeGreaterThan(0);
    expect(PHOTO_CREDITS).toEqual(fromMarkdown);
  });

  it("credits every photo that the app ships", () => {
    const shipped = readdirSync(IMAGES_DIR).filter(
      (name) => /\.(jpe?g|png|webp)$/i.test(name) && !name.startsWith("_orig_"),
    );
    expect(PHOTO_CREDITS.map((credit) => credit.file).sort()).toEqual(shipped.sort());
  });

  it("names only files that exist", () => {
    for (const { file } of PHOTO_CREDITS) expect(existsSync(path.join(IMAGES_DIR, file)), file).toBe(true);
  });

  it("links only to the two licensed sources, over https", () => {
    for (const { sourceUrl, licence } of PHOTO_CREDITS) {
      const host = new URL(sourceUrl).hostname;
      expect(new URL(sourceUrl).protocol).toBe("https:");
      expect(host, sourceUrl).toBe(licence === "Pexels License" ? "www.pexels.com" : "unsplash.com");
    }
  });
});
