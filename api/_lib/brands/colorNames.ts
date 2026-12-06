// A swatch colour from a colour's name, for brands that publish no swatch image (Shopify stores). Approximate on
// purpose: it draws the dot in the colour picker and tells the try-on whether a top is dark (prime.ts), skin-like
// (composite.ts) or light; the photo itself always comes from the brand's own product shot.
const BASE: [RegExp, string][] = [
  [/\bblack|onyx|jet\b/, '#1e1e1e'],
  [/\bcharcoal|graphite|anthracite\b/, '#3a3a3c'],
  [/\bnavy|midnight|indigo\b/, '#1f2a44'],
  [/\bwhite|optic\b/, '#f2f2ef'],
  [/\bivory|cream|off[- ]white|ecru|natural|oat(meal)?\b/, '#ece4d4'],
  [/\bgr[ae]y|heather|silver|stone|slate\b/, '#8c8c8a'],
  [/\bkhaki|sand|camel|tan\b/, '#b9a47e'],
  [/\bbeige|taupe|nude\b/, '#d4c2a4'],
  [/\bbrown|chocolate|coffee|mocha|espresso|cognac\b/, '#6b4a32'],
  [/\bburgundy|wine|maroon|oxblood|plum\b/, '#5e1f2b'],
  [/\bred|cherry|scarlet|crimson\b/, '#a3262a'],
  [/\bpink|rose|blush|mauve\b/, '#e3aebb'],
  [/\borange|rust|terracotta|coral\b/, '#c8643a'],
  [/\byellow|mustard|lemon|butter\b/, '#e2c55a'],
  [/\bolive|army|moss\b/, '#6b6b3a'],
  [/\bgreen|sage|mint|forest|emerald\b/, '#4a7353'],
  [/\bteal|turquoise|aqua\b/, '#2f7f80'],
  [/\bpurple|violet|lavender|lilac\b/, '#7d62a3'],
  [/\bblue|denim|sky|cobalt|chambray\b/, '#4a6fa5'],
];

function mix(hex: string, towards: number, amount: number): string {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${v.map((c) => Math.round(c + (towards - c) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** "Dark Navy Blue" -> navy; "Light Heather Grey" -> a lighter grey. The first base colour named wins. */
export function hexFromColorName(name: string): string | null {
  const text = name.toLowerCase();
  const hit = BASE.find(([re]) => re.test(text));
  if (!hit) return null;
  if (/\b(light|pale|soft|baby|powder|ice)\b/.test(text)) return mix(hit[1], 255, 0.45);
  if (/\b(dark|deep)\b/.test(text)) return mix(hit[1], 0, 0.35);
  return hit[1];
}
