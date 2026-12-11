// Relevance of an offer title to a query. Shops answer fuzzy searches with anything
// that shares a character, so the service ranks offers itself and drops the ones
// that match none of the query's distinctive words.
//
// Distinctive words are the Latin and number parts of a query: model numbers, units
// and sizes such as TJC8048X550_011R, 5x20, 3A, XH2.54, 4P, IPEX, EC11 and M3.
// Everyday Latin words (LED, USB, Pro, Mini) are not: a shop writes them in Chinese or
// leaves them out, so they only add to the rank. Chinese words are generic (fuse,
// antenna, screw) and only add to the rank.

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

// Latin words too common to tell products apart.
const GENERIC = new Set([
  "led", "usb", "rgb", "wifi", "wi-fi", "pro", "max", "mini", "plus", "lite", "ultra", "air",
  "new", "hd", "diy", "pc", "tv", "ac", "dc", "smart", "type-c", "typec", "the", "for", "and",
])

/** The parts of a query: distinctive words with their weight, everyday Latin words, and Chinese runs. */
export function parseQuery(query) {
  const q = normalize(query)
  const latin = [...new Set(q.match(LATIN) ?? [])]
  const words = latin.filter((w) => !GENERIC.has(w)).map((w) => ({ w, weight: /\d/.test(w) ? 3 : 2 }))
  const common = latin.filter((w) => GENERIC.has(w))
  const han = [...new Set(q.match(HAN) ?? [])]
  return { words, common, han, text: q }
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
  const common = parsed.common ?? []
  const matched = parsed.words.filter(({ w }) => hasWord(title, w)).map(({ w }) => w)
  const commonHit = common.filter((w) => hasWord(title, w))
  let got = parsed.words.filter(({ w }) => matched.includes(w)).reduce((n, { weight }) => n + weight, 0)
  let total = parsed.words.reduce((n, { weight }) => n + weight, 0)
  got += commonHit.length
  total += common.length
  let han = 0
  let longest = 0
  const main = parsed.han.reduce((a, b) => (b.length > a.length ? b : a), "")
  for (const run of parsed.han) {
    const c = hanCover(title, run)
    han += c
    if (run === main) longest = c
  }
  got += han
  total += parsed.han.length
  const s = total ? got / total : 0
  // With distinctive words, an offer must match at least one. Without, half of the
  // longest Chinese run (the product, usually), a third of all of them, or one
  // everyday word: shops word the same thing many ways.
  const keep = parsed.words.length
    ? matched.length > 0
    : parsed.han.length
      ? longest >= 0.5 || han / parsed.han.length >= 0.34 || commonHit.length > 0
      : common.length
        ? commonHit.length > 0
        : true
  return { score: Math.round(s * 1000) / 1000, matched: [...matched, ...commonHit], keep }
}

// Words that make an offer something for the product rather than the product: a
// case, a film, a stand, or a part that "fits" it. A query that holds the word asks
// for the accessory itself.
const ACCESSORY = [
  "保護殼", "保護套", "保護皮套", "皮套", "耳機殼", "耳機套", "矽膠套", "收納套", "收納包", "收納盒",
  "保護貼", "玻璃貼", "螢幕貼", "防滑貼", "防汗貼", "貼膜", "包膜", "支架", "掛勾", "掛繩", "吊飾",
  "防塵塞", "殼", "單耳", "適用", "適配", "相容", "兼容", "副廠", "通用款",
]
const ACCESSORY_LATIN = ["case", "cover", "skin"]

/** True when the title is an accessory or a third-party part, and the query did not ask for one. */
export function isAccessory(title, parsed) {
  if (ACCESSORY.some((w) => parsed.text.includes(w)) || ACCESSORY_LATIN.some((w) => hasWord(parsed.text, w))) return false
  const t = normalize(title)
  return ACCESSORY.some((w) => t.includes(w)) || ACCESSORY_LATIN.some((w) => hasWord(t, w))
}

/** The query cut to its model numbers and its longest Chinese run, or "" when that is all of it. */
export function shortQuery(parsed) {
  const main = parsed.han.reduce((a, b) => (b.length > a.length ? b : a), "")
  const parts = [...parsed.words.map(({ w }) => w), ...(main ? [main] : [])]
  const short = parts.join(" ")
  return parts.length && parts.length < parsed.words.length + (parsed.common?.length ?? 0) + parsed.han.length ? short : ""
}

const SIZE = /(?<![a-z0-9.])(\d+(?:\.\d+)?)\s*(tb|t|gb|mb|mah|ma|a|p|w|v|mm|cm|ml|kg|g|吋|寸|入|顆|包|抽)(?![a-z])/g

/**
 * True when the title lists several sizes of one unit (1TB 2TB 4TB, 0.5A 1A 2A, 2p 3p
 * 4p): a listing with options, whose price is the cheapest option's.
 */
export function isMultiOption(title) {
  const seen = new Map()
  for (const [, n, unit] of normalize(title).matchAll(SIZE)) {
    const set = seen.get(unit) ?? new Set()
    set.add(n)
    seen.set(unit, set)
    if (set.size >= 2) return true
  }
  return false
}

// Counts a title gives for what one price buys: 10包, (2顆入), 8入組, 12包X7串, 1030gx6.
const COUNT = /(\d+)\s*(包|入|顆|瓶|罐|捲|卷|條|片|盒|袋|支|個|串|箱|組)/g
// A multiplier counts only when no unit follows it: x10包 is counted as 10包.
const TIMES = /(?<=[a-z㐀-鿿)\]】])x\s*(\d+)(?![\d.]|\s*(?:cm|mm|m\b|包|入|顆|瓶|罐|捲|卷|條|片|盒|袋|支|個|串|箱|組))/g

/**
 * How many units one price buys, from the title: {count, unit} or null. Nested packs
 * multiply (150抽12包X7串 is 84 包); a bare multiplier (1030gx6) counts 件.
 */
export function unitCount(title) {
  const t = normalize(title)
  const seen = new Map()
  let unit = null
  let count = 1
  for (const [, n, u] of t.matchAll(COUNT)) {
    const v = Number(n)
    if (seen.has(u)) {
      if (seen.get(u) !== v) return null
      continue
    }
    seen.set(u, v)
    unit ??= u
    count *= v
  }
  for (const [, n] of t.matchAll(TIMES)) {
    count *= Number(n)
    unit ??= "件"
  }
  return unit && count >= 2 && count <= 10000 ? { count, unit } : null
}
