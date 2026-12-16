import { readFileSync } from "node:fs";
import path from "node:path";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const TOKEN_LINE = /--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6});/g;
const CHANNEL_MAX = 255;
const HEX_RADIX = 16;
// The constants of the WCAG 2 relative luminance formula.
const LINEAR_LIMIT = 0.03928;
const LINEAR_DIVISOR = 12.92;
const GAMMA_OFFSET = 0.055;
const GAMMA_DIVISOR = 1.055;
const GAMMA = 2.4;
const RED_WEIGHT = 0.2126;
const GREEN_WEIGHT = 0.7152;
const BLUE_WEIGHT = 0.0722;
const FLARE = 0.05;

const channel = (hex: string, start: number): number => {
  const value = Number.parseInt(hex.slice(start, start + 2), HEX_RADIX) / CHANNEL_MAX;
  return value <= LINEAR_LIMIT
    ? value / LINEAR_DIVISOR
    : ((value + GAMMA_OFFSET) / GAMMA_DIVISOR) ** GAMMA;
};

export const luminance = (hex: string): number => {
  if (!HEX_COLOR.test(hex)) throw new Error(`${hex} is not a six-digit hex color`);
  return RED_WEIGHT * channel(hex, 1) + GREEN_WEIGHT * channel(hex, 3) + BLUE_WEIGHT * channel(hex, 5);
};

/** The WCAG 2 contrast ratio of two colors, from 1 to 21. */
export const contrastRatio = (first: string, second: string): number => {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [number, number];
  return (light + FLARE) / (dark + FLARE);
};

/** The `--color-*` tokens of the stylesheet, by name without the prefix. */
export const readColorTokens = (): Record<string, string> => {
  const css = readFileSync(path.resolve(process.cwd(), "src/styles/index.css"), "utf8");
  return Object.fromEntries([...css.matchAll(TOKEN_LINE)].map(([, name, value]) => [name, value]));
};
