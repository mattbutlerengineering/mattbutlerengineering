/**
 * What marks text as about an allergy: the word itself, or a common allergen (the EU and
 * Canadian label lists). Guests and staff write in any of the app's languages, so the lines after
 * the first are English, Spanish and French, matched at the start of a word on text without
 * accents. A missed allergy is worse than an extra warning. "gluten-free" stays a diet.
 */
const ALLERGY_PATTERNS: readonly RegExp[] = [
  /all?erg|anaph|anafil|epi-?pen|(?<!do|dough|butter|mi)nut(?!rit|meg)|fish|dairy|lactos/,
  /(?<!\p{L})(?:co?eliac|egg(?!plant)|milk|soy|sesame|crustacean|mollus[ck]|shrimp|prawn|crab|lobster|oyster|clams?(?!\p{L})|mussel|scallop|squid|calamari|almond|cashew|pistachio|pecan|wheat|mustard|sul(?:f|ph)it|celery|lupin)/u,
  /(?<!\p{L})(?:celiac|huevo|leche|lacteo|marisco|pescado|camaron|gamba|langost|calamar|cangrejo|crustaceo|molusco|almeja|mejillon|nuez|nueces|frutos secos|cacahu|mani(?![\p{L}-])|almendra|anacardo|pistacho|avellana|soja|sesamo|ajonjoli|trigo|mostaza|apio(?!\p{L})|altramuz)/u,
  /(?<!\p{L})(?:co?eliaq|oeufs?|lait(?!u)|fruits de mer|poisson|crevette|ecrevisse|langoust|homard|crabe|crustace|mollusque|huitre|noix|noisette|amande|pistache|arachide|cacaho?u|fruits? a coque|ble(?!\p{L})|moutarde|celeri)/u,
];

/** True when `text` names an allergy or a common allergen, whatever its case or accents. */
export function namesAllergen(text: string): boolean {
  const plain = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("œ", "oe");
  return ALLERGY_PATTERNS.some((pattern) => pattern.test(plain));
}
