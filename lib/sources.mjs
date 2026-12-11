// The 2 sources and their answers, turned into one offer shape.
//
// BigGo: a Taiwan price comparison site. Its search covers many shops (Shopee Mall,
// PChome, momo, Yahoo, Coupang and more). Its own MCP server (Funmula-Corp/BigGo-MCP-Server)
// uses the same search endpoint. Its price history endpoint answers other clients than its
// browser extension with records of made-up products, so the service keeps its own history.
// PChome 24h: its own search and price endpoints, read directly for live price and stock.

import { SourceError } from "./http.mjs"

const MINUTE = 60_000
export const TTL = { search: 10 * MINUTE, item: 10 * MINUTE }

/**
 * @typedef {object} Offer
 * @property {string} id `pchome:<Id>` or `biggo:<history key>`
 * @property {"pchome"|"biggo"} source where the offer came from
 * @property {string} store the shop, e.g. "PChome 24h" or "蝦皮商城"
 * @property {string} store_key BigGo's shop key, e.g. tw_pec_momoshop
 * @property {string|null} seller the seller inside a marketplace
 * @property {string} title
 * @property {number} price TWD
 * @property {number|null} list_price TWD, when the shop shows one
 * @property {[number, number]|null} price_range lowest and highest option, when they differ
 * @property {number|null} shipping TWD; null when the source does not say
 * @property {number|null} rating 0 to 5
 * @property {number|null} reviews
 * @property {boolean} ad true when the source marks it as an ad
 * @property {string} url the shop's own page
 */

// Tags, object replacement and control characters out; runs of space to one; a
// reseller's stock code in front of a title ("425016→350260 ") out.
const strip = (s) =>
  String(s ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\uFFFC\uFFFD\p{Cc}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\d{4,}\s*→\s*\d{4,}\s*/, "")
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(+v) ? +v : null)

// ---------- BigGo ----------

const BIGGO_HEADERS = { site: "biggo.com.tw", region: "tw" }

/**
 * Coupang's product page for a coupang.onelink.me app link. The app link sends a
 * desktop browser to the App Store and carries an affiliate tag; the ids in it name
 * the product page, the address coupang.com itself redirects /vp/products/ to.
 */
export function coupangUrl(u) {
  let url
  try {
    url = new URL(u)
  } catch {
    return null
  }
  if (url.host !== "coupang.onelink.me") return null
  const deep = url.searchParams.get("deep_link_value")
  const ids = deep && /^coupang:\/\/product\?/.test(deep) ? new URLSearchParams(deep.slice(deep.indexOf("?") + 1)) : url.searchParams
  const pid = ids.get("pId") ?? url.searchParams.get("pageKey")
  const item = ids.get("itemId")
  const vendor = ids.get("vendorItemId")
  if (!pid || !/^\d+$/.test(pid)) return null
  const q = new URLSearchParams()
  if (item && /^\d+$/.test(item)) q.set("itemId", item)
  if (vendor && /^\d+$/.test(vendor)) q.set("vendorItemId", vendor)
  const qs = q.toString()
  return `https://www.tw.coupang.com/products/${pid}${qs ? `?${qs}` : ""}`
}

function shopUrl(x) {
  let u = String(x.purl ?? "")
  if (/^https?%3A/i.test(u)) u = decodeURIComponent(u)
  if (/^https:\/\//.test(u)) return coupangUrl(u) ?? u
  if (/^\/r\//.test(String(x.affurl ?? ""))) return `https://biggo.com.tw${x.affurl}`
  return `https://biggo.com.tw/s/${encodeURIComponent(strip(x.title))}`
}

/** @returns {Offer[]} */
export function biggoOffers(data) {
  if (!data || data.result !== true || !Array.isArray(data.list)) throw new SourceError("biggo", "unexpected search answer; the site may have changed")
  const out = []
  for (const x of data.list) {
    if (x.is_expired || x.is_notfound || x.is_offline || x.is_adult) continue
    const price = num(x.price)
    const key = x.history_id || (x.nindex && x.oid ? `${x.nindex}-${x.oid}` : "")
    if (price === null || !key) continue
    const lo = num(x.price_range_min)
    const hi = num(x.price_range_max)
    out.push({
      id: `biggo:${key}`,
      source: "biggo",
      store: strip(x.store?.name) || x.nindex,
      store_key: x.nindex,
      oid: String(x.oid ?? ""),
      seller: strip(x.shop?.name) || null,
      title: strip(x.title),
      price,
      list_price: null,
      price_range: lo !== null && hi !== null && lo !== hi ? [lo, hi] : null,
      shipping: null,
      rating: null,
      reviews: null,
      ad: Boolean(x.is_ad),
      url: shopUrl(x),
    })
  }
  return out
}

export async function biggoSearch(http, query, fresh = false) {
  const url = `https://api.biggo.com/api/v1/spa/search/${encodeURIComponent(query)}/product`
  return biggoOffers(await http.json("biggo", url, { headers: BIGGO_HEADERS, ttlMs: TTL.search, fresh }))
}

// ---------- PChome 24h ----------

export const PCHOME_ID = /^[A-Z0-9]{4,8}-[A-Z0-9]{6,12}$/

/** @returns {Offer[]} */
export function pchomeOffers(data) {
  if (!data || !Array.isArray(data.Prods)) {
    if (data && data.TotalRows === 0) return []
    throw new SourceError("pchome", "unexpected search answer; the site may have changed")
  }
  const out = []
  for (const p of data.Prods) {
    const price = num(p.Price)
    if (!p.Id || !PCHOME_ID.test(p.Id) || price === null) continue
    const list = num(p.OriginPrice)
    out.push({
      id: `pchome:${p.Id}`,
      source: "pchome",
      store: "PChome 24h",
      store_key: "tw_ec_pchome24h",
      oid: p.Id,
      seller: p.isPChome === 1 ? "PChome 24h" : null,
      title: strip(p.Name),
      price,
      list_price: list !== null && list > price ? list : null,
      price_range: null,
      shipping: null,
      rating: num(p.ratingValue) || null,
      reviews: num(p.reviewCount) || null,
      ad: false,
      url: `https://24h.pchome.com.tw/prod/${p.Id}`,
    })
  }
  return out
}

export async function pchomeSearch(http, query, fresh = false) {
  const url = `https://ecshweb.pchome.com.tw/search/v4.3/all/results?q=${encodeURIComponent(query)}&page=1`
  return pchomeOffers(await http.json("pchome", url, { ttlMs: TTL.search, fresh }))
}

/** Live price and stock of one PChome product. */
export function pchomePriceParse(data, id) {
  const r = Array.isArray(data) ? data.find((x) => String(x?.Id ?? "").startsWith(id)) : null
  if (!r) return null
  const price = num(r.Price?.P)
  if (price === null) return null
  const list = num(r.Price?.M)
  const qty = num(r.Qty)
  return {
    price,
    list_price: list !== null && list > price ? list : null,
    in_stock: r.ButtonType === "ForSale" && (qty === null || qty > 0),
    stock: qty,
  }
}

export async function pchomePrice(http, id, fresh = false) {
  const url = `https://ecapi-cdn.pchome.com.tw/ecshop/prodapi/v2/prod/button&id=${encodeURIComponent(id)}&fields=Id,Price,Qty,ButtonType,SaleStatus`
  return pchomePriceParse(await http.json("pchome", url, { ttlMs: TTL.item, fresh }), id)
}
