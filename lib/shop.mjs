// What the tools do: search, item, history and watches, over the 2 sources and the database.
import { SourceError } from "./http.mjs"
import { PCHOME_ID, biggoHistory, biggoSearch, pchomePrice, pchomeSearch } from "./sources.mjs"

const MOMO = "tw_pec_momoshop"
const SHOPEE = /shopee/

export class ShopError extends Error {}

/** Character bigram overlap of 2 titles, 0 to 1. */
export function similarity(a, b) {
  const grams = (s) => {
    const t = String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
    const g = new Set()
    for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2))
    return g
  }
  const x = grams(a)
  const y = grams(b)
  if (!x.size || !y.size) return 0
  let both = 0
  for (const g of x) if (y.has(g)) both++
  return (2 * both) / (x.size + y.size)
}

function parseId(id) {
  const m = /^(pchome|biggo):(.+)$/.exec(String(id ?? "").trim())
  if (!m) throw new ShopError(`"${id}" is not an item id. Use an id from search: pchome:<Id> or biggo:<key>.`)
  if (m[1] === "pchome" && !PCHOME_ID.test(m[2])) throw new ShopError(`"${m[2]}" is not a PChome product id.`)
  return { kind: m[1], ref: m[2] }
}

const errText = (e) => (e instanceof SourceError ? e.message.replace(/^\w+: /, "") : String(e?.message ?? e))

export class Shop {
  /**
   * @param {object} o
   * @param {import("node:sqlite").DatabaseSync} o.db
   * @param {import("./http.mjs").Polite} o.http
   * @param {() => number} [o.now]
   * @param {number} [o.checkHours] how often a watch is checked
   */
  constructor({ db, http, now = Date.now, checkHours = 6 }) {
    this.db = db
    this.http = http
    this.now = now
    this.checkHours = checkHours
  }

  iso() {
    return new Date(this.now()).toISOString()
  }

  remember(o, biggoKey = null) {
    this.db
      .prepare(
        `insert into items (id, title, url, store, biggo_key, last_price, seen_at) values (?, ?, ?, ?, ?, ?, ?)
         on conflict (id) do update set title = excluded.title, url = excluded.url, store = excluded.store,
           biggo_key = coalesce(excluded.biggo_key, items.biggo_key), last_price = excluded.last_price, seen_at = excluded.seen_at`,
      )
      .run(o.id, o.title, o.url, o.store, biggoKey, o.price, this.iso())
  }

  known(id) {
    return this.db.prepare("select * from items where id = ?").get(id) ?? null
  }

  snapshot(id, price) {
    const last = this.db.prepare("select at, price from snapshots where item_id = ? order by at desc limit 1").get(id)
    // One point an hour is enough, unless the price moved.
    if (last && last.price === price && this.now() - Date.parse(last.at) < 3_600_000) return
    this.db.prepare("insert into snapshots (item_id, at, price) values (?, ?, ?)").run(id, this.iso(), price)
  }

  /**
   * Search every source at once and merge the offers.
   * @param {{query: string, limit?: number, sort?: "relevance"|"price", min_price?: number, max_price?: number}} a
   */
  async search({ query, limit = 20, sort = "relevance", min_price, max_price }) {
    const q = String(query ?? "").trim()
    if (!q) throw new ShopError("Say what to search for.")
    if (q.length > 100) throw new ShopError("A query is 100 characters at most.")
    const [p, b] = await Promise.allSettled([pchomeSearch(this.http, q), biggoSearch(this.http, q)])
    const pchome = p.status === "fulfilled" ? p.value : []
    const biggo = b.status === "fulfilled" ? b.value : []
    if (p.status === "rejected" && b.status === "rejected") {
      throw new ShopError(`Every source failed. PChome: ${errText(p.reason)}. BigGo: ${errText(b.reason)}.`)
    }

    // PChome read directly wins over BigGo's copy of the same product; keep BigGo's key for history.
    const direct = new Map(pchome.map((o) => [o.oid, o]))
    const keys = new Map()
    const rest = []
    for (const o of biggo) {
      if (o.store_key === "tw_ec_pchome24h" && direct.has(o.oid)) keys.set(o.oid, o.id.slice("biggo:".length))
      else rest.push(o)
    }
    for (const o of pchome) this.remember(o, keys.get(o.oid) ?? null)
    for (const o of rest) this.remember(o)

    let all = []
    for (let i = 0; i < Math.max(pchome.length, rest.length); i++) {
      if (pchome[i]) all.push(pchome[i])
      if (rest[i]) all.push(rest[i])
    }
    if (min_price != null) all = all.filter((o) => o.price >= min_price)
    if (max_price != null) all = all.filter((o) => o.price <= max_price)
    // Ads go last in relevance order; sort is stable, so the rest keep their rank.
    all.sort(sort === "price" ? (x, y) => x.price - y.price : (x, y) => Number(x.ad) - Number(y.ad))
    const results = all.slice(0, Math.min(Math.max(1, limit), 50)).map(({ oid, store_key, ...o }) => o)

    const notes = []
    const sources = {
      pchome: p.status === "fulfilled" ? { ok: true, offers: pchome.length } : { ok: false, error: errText(p.reason) },
      biggo: b.status === "fulfilled" ? { ok: true, offers: biggo.length } : { ok: false, error: errText(b.reason) },
    }
    if (!sources.pchome.ok) notes.push(`PChome failed (${sources.pchome.error}); PChome offers come only from BigGo and may be older.`)
    if (!sources.biggo.ok) notes.push(`BigGo failed (${sources.biggo.error}); these are PChome offers only, with no momo, Shopee or other shops.`)
    else {
      const momo = biggo.filter((o) => o.store_key === MOMO).length
      const shopee = biggo.filter((o) => SHOPEE.test(o.store_key)).length
      notes.push(
        momo
          ? `momo: ${momo} offers, through BigGo.`
          : "momo: not covered for this query (none in BigGo's results; momo is not searched directly).",
      )
      notes.push(shopee ? `Shopee: ${shopee} offers, through BigGo.` : "Shopee: none in BigGo's results for this query.")
    }
    if (!results.length) notes.push("No offer matched. Try fewer words or another price range.")
    return { query: q, results, sources, notes }
  }

  /** Current price of one item, read fresh when asked. */
  async item({ id }, fresh = false) {
    const { kind, ref } = parseId(id)
    let seen = this.known(id)
    if (kind === "pchome") {
      let live
      try {
        live = await pchomePrice(this.http, ref, fresh)
      } catch (e) {
        throw new ShopError(`PChome failed: ${errText(e)}`)
      }
      if (!live) throw new ShopError(`PChome has no product ${ref}, or it is gone.`)
      if (!seen) {
        // Name an item never seen in a search: PChome finds it by its id.
        const found = (await pchomeSearch(this.http, ref).catch(() => [])).find((o) => o.oid === ref)
        if (found) this.remember(found)
        seen = this.known(id)
      }
      const out = {
        id,
        source: "pchome",
        store: "PChome 24h",
        title: seen?.title ?? ref,
        ...live,
        url: `https://24h.pchome.com.tw/prod/${ref}`,
        checked_at: this.iso(),
      }
      this.db.prepare("update items set last_price = ?, seen_at = ? where id = ?").run(out.price, out.checked_at, id)
      this.snapshot(id, out.price)
      return out
    }
    let h
    try {
      h = await biggoHistory(this.http, ref, 30, fresh)
    } catch (e) {
      throw new ShopError(`BigGo failed: ${errText(e)}`)
    }
    const price = h?.price ?? h?.points.at(-1)?.price ?? null
    if (!h || price === null) throw new ShopError(`BigGo has no price for ${ref}.`)
    const out = {
      id,
      source: "biggo",
      store: seen?.store ?? ref.split("-")[0],
      title: seen?.title ?? h.title,
      price,
      list_price: null,
      in_stock: null,
      stock: null,
      url: seen?.url ?? `https://biggo.com.tw/s/${encodeURIComponent(h.title)}`,
      checked_at: this.iso(),
      note: "BigGo's latest price; open the shop page for stock and options.",
    }
    if (!seen) this.remember({ ...out })
    else this.db.prepare("update items set last_price = ?, seen_at = ? where id = ?").run(price, out.checked_at, id)
    this.snapshot(id, price)
    return out
  }

  /** Price history: BigGo's record when it is the same product, plus the service's own points. */
  async history({ id, days = 90 }) {
    const { kind, ref } = parseId(id)
    const d = Math.min(Math.max(Math.round(days), 7), 730)
    const seen = this.known(id)
    const key = kind === "biggo" ? ref : (seen?.biggo_key ?? `tw_ec_pchome24h-${ref}`)
    const notes = []
    let h = null
    try {
      h = await biggoHistory(this.http, key, d)
    } catch (e) {
      notes.push(`BigGo history failed (${errText(e)}); only the service's own points are shown.`)
    }
    // BigGo can file another product under a PChome id: keep its record only when the titles match.
    if (h && kind === "pchome" && !seen) {
      notes.push("BigGo's record could not be matched to this product; search for it first.")
      h = null
    }
    if (h && seen && h.title && similarity(seen.title, h.title) < 0.3) {
      notes.push(`BigGo's record is a different product ("${h.title}"); it was left out.`)
      h = null
    }
    const since = new Date(this.now() - d * 86_400_000).toISOString()
    const own = this.db
      .prepare("select at, price from snapshots where item_id = ? and at >= ? order by at")
      .all(id, since)
      .map((r) => ({ at: r.at, price: r.price, source: "shop" }))
    const points = [...(h?.points ?? []).filter((p) => p.at >= since).map((p) => ({ ...p, source: "biggo" })), ...own].sort((a, b) =>
      a.at.localeCompare(b.at),
    )
    if (!points.length) notes.push("No history yet. A watch records a point every check.")
    const prices = points.map((p) => p.price)
    return {
      id,
      title: seen?.title ?? h?.title ?? ref,
      days: d,
      current_price: seen?.last_price ?? h?.price ?? prices.at(-1) ?? null,
      low: prices.length ? Math.min(...prices) : null,
      high: prices.length ? Math.max(...prices) : null,
      points,
      notes,
    }
  }

  watchRow(r) {
    return {
      id: r.item_id,
      below: r.below,
      note: r.note,
      last_price: r.last_price,
      last_checked: r.last_checked,
      waiting: r.armed === 1,
      failures: r.failures,
      last_error: r.last_error,
      title: this.known(r.item_id)?.title ?? r.item_id,
    }
  }

  /** Watch an item: Kilo hears when its price is at or under `below`. */
  async watch({ id, below, note = "" }) {
    if (!Number.isFinite(below) || below <= 0) throw new ShopError("below is a price in TWD, more than 0.")
    const now = await this.item({ id }, true)
    this.db
      .prepare(
        `insert into watches (item_id, below, note, last_price, last_checked, created_at) values (?, ?, ?, ?, null, ?)
         on conflict (item_id) do update set below = excluded.below, note = excluded.note, armed = 1, failures = 0, last_error = null`,
      )
      .run(id, Math.round(below), String(note).slice(0, 200), now.price, this.iso())
    const row = this.db.prepare("select * from watches where item_id = ?").get(id)
    return {
      watch: this.watchRow(row),
      price_now: now.price,
      note:
        now.price <= below
          ? "The price is already at or under the target: the next check tells Kilo."
          : `Checked every ${this.checkHours} hours.`,
    }
  }

  async unwatch({ id }) {
    parseId(id)
    const r = this.db.prepare("delete from watches where item_id = ?").run(id)
    if (!r.changes) throw new ShopError(`No watch on ${id}.`)
    return { removed: id }
  }

  async watches() {
    return { watches: this.db.prepare("select * from watches order by created_at").all().map((r) => this.watchRow(r)) }
  }

  /**
   * Check the watches that are due, and return every notice Kilo has not acknowledged.
   * A watch that fails 3 checks in a row makes a notice too, so it never stops in silence.
   */
  async check({ all = false } = {}) {
    const cutoff = new Date(this.now() - this.checkHours * 3_600_000).toISOString()
    const due = this.db
      .prepare(all ? "select * from watches" : "select * from watches where last_checked is null or last_checked <= ?")
      .all(...(all ? [] : [cutoff]))
    let checked = 0
    const errors = []
    for (const w of due) {
      try {
        const it = await this.item({ id: w.item_id }, true)
        checked++
        const under = it.price <= w.below
        this.db
          .prepare("update watches set last_price = ?, last_checked = ?, failures = 0, last_error = null, armed = ? where id = ?")
          .run(it.price, this.iso(), under ? 0 : 1, w.id)
        if (under && w.armed) {
          this.db
            .prepare("insert into notices (kind, watch_id, item_id, title, price, below, url, detail, at) values ('drop', ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(w.id, w.item_id, it.title, it.price, w.below, it.url, w.note, this.iso())
        }
      } catch (e) {
        const failures = w.failures + 1
        errors.push({ id: w.item_id, error: errText(e) })
        this.db.prepare("update watches set failures = ?, last_error = ?, last_checked = ? where id = ?").run(failures, errText(e), this.iso(), w.id)
        if (failures === 3) {
          const seen = this.known(w.item_id)
          this.db
            .prepare("insert into notices (kind, watch_id, item_id, title, price, below, url, detail, at) values ('failing', ?, ?, ?, null, ?, ?, ?, ?)")
            .run(w.id, w.item_id, seen?.title ?? w.item_id, w.below, seen?.url ?? "", errText(e), this.iso())
        }
      }
    }
    return { checked, errors, notices: this.pending() }
  }

  pending() {
    return this.db.prepare("select id, kind, item_id, title, price, below, url, detail, at from notices where acked_at is null order by id").all()
  }

  ack(ids) {
    const stmt = this.db.prepare("update notices set acked_at = ? where id = ? and acked_at is null")
    let n = 0
    for (const id of ids) n += Number(stmt.run(this.iso(), id).changes)
    return { acked: n }
  }
}
