/**
 * What marks text as about an allergy: the word itself, or a common allergen (the EU and
 * Canadian label lists). Guests and staff write in any of the app's languages, so the last
 * three lines are English, Spanish and French, matched at the start of a word on text without
 * accents. A missed allergy is worse than an extra warning. "gluten-free" stays a diet,
 * and "gluten intolerant" does not. Left out for their other meanings: "sole", "bar", Spanish
 * "rape" (monkfish) and "dorada" (bream), and French "colin" (hake), also a name.
 */
const ALLERGY_PATTERNS: readonly RegExp[] = [
  /intoleran|gluten[ -]sensitiv|sensitiv(?:e|ity) to gluten|sensib\p{L}{0,8} a[lu] gluten/u,
  /all?erg|anaph|anafil|epi-?pen|(?<!do|dough|butter|mi)nut(?!rit|meg)|fish|seafood|dairy|lactos|milk|wheat|sul(?:f|ph)it/,
  /(?<!\p{L})(?:co?eliac|egg(?!plant)|soy|sesame|crustacean|mollus[ck]|shrimp|prawn|crab|lobster|oyster|clams?(?!\p{L})|mussel|scallop|squid|calamari|octopus|salmon|tunas?(?!\p{L})|anchov|trout|sardine|mackerel|hakes?(?!\p{L})|tilapia|snapper|pollock|herring|halibut|haddock|sea ?bass|sea bream|(?:dover|lemon) sole|turbot|grouper|cod(?!\p{L})|barley|rye(?!\p{L})|oats?(?!\p{L})|almond|cashew|pistachio|pecan|mustard|celery|lupin)/u,
  /(?<!\p{L})(?:celiac|huevo|leche|lacteo|marisco|pescado|camaron|gamba|langost|calamar|pulpo|atun(?:es)?(?!\p{L})|anchoa|boqueron|bacalao|trucha|sardina|caballa|merluza|arenque|fletan|eglefino|lubina|besugo|lenguado|rodaballo|pez(?!\p{L})|meros?(?!\p{L})|frutos de mar|cebada|centeno|avenas?(?!\p{L})|cangrejo|crustaceo|molusco|almeja|mejillon|nuez|nueces|frutos secos|cacahu|mani(?![\p{L}-])|almendra|anacardo|pistacho|avellana|soja|sesamo|ajonjoli|trigo|mostaza|apio(?!\p{L})|altramu[zc])/u,
  /(?<!\p{L})(?:co?eliaq|oeufs?|lait(?!u)|fruits de mer|poisson|saumon|thons?(?!\p{L})|anchois|cabillaud|morue|truite|maquereau|merlu|hareng|aiglefin|eglefin|loup de mer|dorade|daurade|limande|espadon|merou|lottes?(?!\p{L})|poulpe|orge(?!\p{L})|seigle|avoine|crevette|ecrevisse|langoust|homard|crabe|crustace|mollusque|huitre|noix|noisette|amande|pistache|arachide|cacaho?u|fruits? a coque|ble(?!\p{L})|moutarde|celeri)/u,
];

/** True when `text` names an allergy or a common allergen, whatever its case or accents. */
export function namesAllergen(text: string): boolean {
  const plain = text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("œ", "oe");
  return ALLERGY_PATTERNS.some((pattern) => pattern.test(plain));
}
