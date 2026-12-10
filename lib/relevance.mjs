// Relevance of an offer title to a query. Shops answer fuzzy searches with anything
// that shares a character, so the service ranks offers itself and drops the ones
// that match none of the query's distinctive words.
//
// Distinctive words are the Latin and number parts of a query: model numbers, units
// and sizes such as TJC8048X550_011R, 5x20, 3A, XH2.54, 4P, IPEX, EC11 and M3.
// Chinese words are generic (fuse, antenna, screw) and only add to the rank.

/** Lower case, full-width to half-width, and 5*20 or 5×20 written as 5x20. */
export function normalize(s) {
  return String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d)\s*[*×xX]\s*(\d)/g, "$1x$2")
}

const LATIN = /[a-z0-9](?:[a-z0-9._\-/]*[a-z0-9])?/g
const HAN = /[㐀-鿿]+/g
const strip = (s) => s.replace(/[\s._\-/]/g, "")
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The parts of a query: distinctive words with their weight, and Chinese runs. */
export function parseQuery(query) {
  const q = normalize(query)
  const words = [...new Set(q.match(LATIN) ?? [])].map((w) => ({ w, weight: /\d/.test(w) ? 3 : 2 }))
  const han = [...new Set(q.match(HAN) ?? [])]
  return { words, han }
}

/** A word matches when it stands alone: no letter or digit before it, no digit after it. */
export function hasWord(title, w) {
  const t = normalize(title)
  if (new RegExp(`(?<![a-z0-9.])${esc(w)}(?![0-9])`).test(t)) return true
  // Long model numbers also match with their separators written differently.
  return w.length >= 6 && strip(t).includes(strip(w))
}

function bigrams(s) {
  if (s.length < 2) return [s]
  const out = []
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2))
  return out
}

/** Share of a Chinese run's character pairs found in the title, 0 to 1. */
function hanCover(title, run) {
  const t = normalize(title)
  const grams = bigrams(run)
  return grams.filter((g) => t.includes(g)).length / grams.length
}

/**
 * Score a title against a parsed query.
 * @returns {{score: number, matched: string[], keep: boolean}}
 */
export function score(title, parsed) {
  const matched = parsed.words.filter(({ w }) => hasWord(title, w)).map(({ w }) => w)
  let got = parsed.words.filter(({ w }) => matched.includes(w)).reduce((n, { weight }) => n + weight, 0)
  let total = parsed.words.reduce((n, { weight }) => n + weight, 0)
  let han = 0
  for (const run of parsed.han) han += hanCover(title, run)
  got += han
  total += parsed.han.length
  const s = total ? got / total : 0
  // With distinctive words, an offer must match at least one. Without, half of the Chinese.
  const keep = parsed.words.length ? matched.length > 0 : parsed.han.length ? han / parsed.han.length >= 0.5 : true
  return { score: Math.round(s * 1000) / 1000, matched, keep }
}
