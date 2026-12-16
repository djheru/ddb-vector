/**
 * Photo credits, copied from public/images/CREDITS.md. A unit test compares
 * this list with that file, so a change there fails the build until it is
 * copied here.
 */
export interface PhotoCredit {
  readonly file: string;
  readonly subject: string;
  readonly photographer: string;
  readonly sourceUrl: string;
  readonly licence: "Pexels License" | "Unsplash License";
}

export const PHOTO_CREDITS: readonly PhotoCredit[] = [
  {
    file: "cuisine-italian.jpg",
    subject: "Penne pasta in a dark bowl on a wooden board",
    photographer: "helia ghaharian",
    sourceUrl: "https://www.pexels.com/photo/pasta-on-black-plate-15746089/",
    licence: "Pexels License",
  },
  {
    file: "cuisine-indian.jpg",
    subject: "Curry with naan, onion salad, and chutney",
    photographer: "dhiraj jain",
    sourceUrl: "https://www.pexels.com/photo/top-view-of-an-indian-dish-with-onions-and-flatbread-on-the-side-12737918/",
    licence: "Pexels License",
  },
  {
    file: "cuisine-french.jpg",
    subject: "Ratatouille-style vegetable stew in a cast-iron dish",
    photographer: "Marcelo Verfe",
    sourceUrl: "https://www.pexels.com/photo/a-vegetable-stew-in-a-dish-16699418/",
    licence: "Pexels License",
  },
  {
    file: "cuisine-mexican.jpg",
    subject: "Four tacos with limes and salsas",
    photographer: "alex martinez",
    sourceUrl: "https://www.pexels.com/photo/variety-of-tacos-in-close-up-photography-9525081/",
    licence: "Pexels License",
  },
  {
    file: "cuisine-thai.jpg",
    subject: "Pad thai on a dark wooden table",
    photographer: "Scott McNiel",
    sourceUrl: "https://www.pexels.com/photo/a-meal-on-a-plate-2636718/",
    licence: "Pexels License",
  },
  {
    file: "cuisine-japanese.jpg",
    subject: "Ramen bowl with egg, pork, and chopsticks",
    photographer: "Caio Pezzo",
    sourceUrl: "https://www.pexels.com/photo/traditional-japanese-ramen-with-chopsticks-31264126/",
    licence: "Pexels License",
  },
  {
    file: "cuisine-greek.jpg",
    subject: "Greek salad with feta on dark slate",
    photographer: "Antonio Di Giacomo",
    sourceUrl: "https://www.pexels.com/photo/mediterranean-greek-salad-with-fresh-ingredients-31300917/",
    licence: "Pexels License",
  },
  {
    file: "cuisine-korean.jpg",
    subject: "Bibimbap in a hot stone bowl",
    photographer: "J MAD",
    sourceUrl: "https://www.pexels.com/photo/cooked-food-on-black-bowl-12973148/",
    licence: "Pexels License",
  },
  {
    file: "hero-table.jpg",
    subject: "Lamp-lit table with three dishes and drinks",
    photographer: "Szymon Shields",
    sourceUrl: "https://www.pexels.com/photo/elegant-dinner-setting-with-wine-and-gourmet-dishes-34989205/",
    licence: "Pexels License",
  },
  {
    file: "pantry.jpg",
    subject: "Spices and dried chillies on wooden spoons",
    photographer: "ax.markazi babaiyan",
    sourceUrl: "https://www.pexels.com/photo/spices-on-wooden-spoons-9575086/",
    licence: "Pexels License",
  },
  {
    file: "hands-cooking.jpg",
    subject: "Hand with a spoon and pan above plated dishes",
    photographer: "Yente Van Eynde",
    sourceUrl: "https://www.pexels.com/photo/person-holding-bowl-2403392/",
    licence: "Pexels License",
  },
];
