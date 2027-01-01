/** Latin letters NFKD leaves whole, in the ASCII they are usually written as. */
const PLAIN_LETTERS: Readonly<Record<string, string>> = {
  æ: "ae",
  ð: "d",
  ø: "o",
  þ: "th",
  ß: "ss",
  đ: "d",
  ħ: "h",
  ı: "i",
  ĸ: "k",
  ł: "l",
  ŋ: "ng",
  œ: "oe",
  ŧ: "t",
};

/**
 * "chefs-late-night" from "Chef's Late Night": lowercase, without accents or apostrophes, each run
 * of anything else one hyphen. Empty when no letter or digit is left.
 */
export function slugify(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[æðøþßđħıĸłŋœŧ]/g, (letter) => PLAIN_LETTERS[letter] ?? letter)
      // The middle dot is what NFKD leaves of "ŀ".
      .replace(/['’‘ʼ·]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
  );
}
