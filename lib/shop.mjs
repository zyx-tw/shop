// What the tools do: search, item, history and watches, over the 2 sources and the database.
import { SourceError } from "./http.mjs"
import { isAccessory, isMultiOption, normalize, parseQuery, score, shortQuery, unitCount } from "./relevance.mjs"
import { PCHOME_ID, biggoSearch, pchomePrice, pchomeSearch } from "./sources.mjs"

const MOMO = "tw_pec_momoshop"
const SHOPEE = /shopee/
const RUTEN = "tw_bid_ruten"

// Wording for the npm package on a person's own machine. The hosted service overrides it.
export const LOCAL_TEXT = {
  noMatch: "No good match in these shops. Check the model number, or try fewer words.",
  alreadyUnder: "The price is already at or under the target: the next watches call reports it.",
  checkedEvery: (h) => `Checked by the watches tool, at most every ${h} hours, only while the MCP client runs.`,
}

/** One search result without empty fields: what an agent reads, and nothing else. */
function compact({ o, score: relevance, matched, accessory, multi }) {
  const { oid, store_key, ...rest } = o
  const out = {}
  for (const [k, v] of Object.entries(rest)) if (v !== null && !(k === "ad" && v === false)) out[k] = v
  // A unit price only where one price buys one known count, not a choice of sizes.
  const u = multi ? null : unitCount(o.title)
  if (u) Object.assign(out, { count: u.count, unit: u.unit, unit_price: Math.round((o.price / u.count) * 100) / 100 })
  out.relevance = relevance
  out.matched = matched
  if (accessory) out.accessory = true
  if (multi) out.multi_option = true
  return out
}

export class ShopError extends Error {
  constructor(message, { wait = false } = {}) {
    super(message)
    this.wait = wait
  }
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
   * @param {Partial<typeof LOCAL_TEXT>} [o.text] the hosted service's wording (lib/hosted.mjs)
   */
  constructor({ db, http, now = Date.now, checkHours = 6, text = {} }) {
    this.text = { ...LOCAL_TEXT, ...text }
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

  /** Ask every source at once and merge their offers, PChome direct first. */
  async gather(q) {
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
    for (const o of [...pchome, ...rest]) this.snapshot(o.id, o.price)

    const all = []
    const ids = new Set()
    const add = (o) => {
      // BigGo lists some offers twice, once as an ad: keep the first.
      if (o && !ids.has(o.id)) all.push(o), ids.add(o.id)
    }
    for (let i = 0; i < Math.max(pchome.length, rest.length); i++) add(pchome[i]), add(rest[i])
    return { p, b, pchome, biggo, all }
  }

  /**
   * Search every source at once and merge the offers.
   * @param {{query: string, limit?: number, sort?: "relevance"|"price", min_price?: number, max_price?: number}} a
   */
  async search({ query, limit = 8, sort = "relevance", min_price, max_price }) {
    const q = String(query ?? "").trim()
    if (!q) throw new ShopError("Say what to search for.")
    if (q.length > 100) throw new ShopError("A query is 100 characters at most.")

    const inRange = (o) => (min_price == null || o.price >= min_price) && (max_price == null || o.price <= max_price)
    const rank = (all, parsed) => {
      const scored = all.filter(inRange).map((o) => ({
        o,
        ...score(o.title, parsed),
        accessory: isAccessory(o.title, parsed),
        multi: Boolean(o.price_range) || isMultiOption(o.title),
      }))
      return { scored, kept: scored.filter((x) => x.keep) }
    }

    let parsed = parseQuery(q)
    let got = await this.gather(q)
    let { scored, kept } = rank(got.all, parsed)
    // Shops search for every word: a long description finds nothing a short name finds.
    // When nothing fits, search once more for the model numbers and the longest Chinese
    // run, and rank against that.
    let searched = q
    const short = shortQuery(parsed)
    if (!kept.length && short && short !== normalize(q)) {
      const again = await this.gather(short)
      const parsedShort = parseQuery(short)
      const r = rank(again.all, parsedShort)
      if (r.kept.length) ;({ scored, kept } = r), (got = again), (parsed = parsedShort), (searched = short)
    }
    const { p, b, pchome, biggo, all } = got
    const dropped = scored.length - kept.length

    // The product before things for it. Sorting by price: offers that hold every model
    // number and size first, then listings priced by their cheapest option.
    const words = parsed.words.map(({ w }) => w)
    const full = (x) => words.every((w) => x.matched.includes(w))
    const group = (x) => (x.accessory ? 4 : 0) + (sort === "price" ? (full(x) ? 0 : 2) + (x.multi ? 1 : 0) : 0)
    kept.sort(
      (x, y) =>
        group(x) - group(y) ||
        (sort === "price" ? x.o.price - y.o.price : y.score - x.score || Number(x.o.ad) - Number(y.o.ad)),
    )
    // The same title at the same price in one shop is one offer.
    const seen = new Set()
    kept = kept.filter((x) => {
      const k = `${x.o.store}|${x.o.title}|${x.o.price}`
      return seen.has(k) ? false : (seen.add(k), true)
    })
    const results = kept.slice(0, Math.min(Math.max(1, limit), 50)).map((x) => compact(x))

    const notes = []
    const sources = {
      pchome: p.status === "fulfilled" ? { ok: true, offers: pchome.length } : { ok: false, error: errText(p.reason) },
      biggo: b.status === "fulfilled" ? { ok: true, offers: biggo.length } : { ok: false, error: errText(b.reason) },
    }
    if (searched !== q) notes.push(`Nothing fit the whole query, so this searched "${searched}". Check each title against what was asked.`)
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
      const ruten = biggo.filter((o) => o.store_key === RUTEN).length
      notes.push(ruten ? `Ruten (露天): ${ruten} offers, through BigGo.` : "Ruten (露天): none in BigGo's results for this query.")
    }
    if (dropped) notes.push(`Dropped ${dropped} offers whose titles match none of: ${words.join(", ") || parsed.han.join(", ")}.`)
    if (results.length && results.every((o) => o.accessory))
      notes.push("Every match is an accessory or a part that fits the product, not the product itself. Try other words or a min_price.")
    if (results.some((o) => o.unit_price != null))
      notes.push("unit_price is the price over count, read from the title (10包, 2顆入, 12包X7串). Compare it for packs of different sizes.")
    const unrated = results.filter((o) => o.rating == null).length
    if (unrated) notes.push(`${unrated} of ${results.length} offers have no rating here (BigGo gives none). Read the shop page before recommending one.`)
    if (results.some((o) => o.multi_option))
      notes.push("multi_option: the listing has several sizes or options and shows its cheapest one, which may not be the size asked for.")
    if (!results.length)
      notes.push(
        all.length
          ? this.text.noMatch
          : "No offer matched. Try fewer words or another price range.",
      )
    return { query: q, results, sources, notes }
  }

  /** Current price of one item, read fresh when asked. */
  async item({ id }, fresh = false) {
    const { kind, ref } = parseId(id)
    const seen = this.known(id)
    if (kind === "pchome") {
      // The button endpoint has stock and the regular price; a search for the id has the sale price.
      let live, found
      try {
        ;[live, found] = await Promise.all([
          pchomePrice(this.http, ref, fresh),
          pchomeSearch(this.http, ref, fresh).then((list) => list.find((o) => o.oid === ref)),
        ])
      } catch (e) {
        throw new ShopError(`PChome failed: ${errText(e)}`, { wait: e?.wait })
      }
      if (!live) throw new ShopError(`PChome has no product ${ref}, or it is gone.`)
      if (found) this.remember(found)
      const sale = found && found.price < live.price ? found.price : null
      const out = {
        id,
        source: "pchome",
        store: "PChome 24h",
        title: found?.title ?? seen?.title ?? ref,
        price: sale ?? live.price,
        list_price: sale ? live.price : live.list_price,
        in_stock: live.in_stock,
        stock: live.stock,
        url: `https://24h.pchome.com.tw/prod/${ref}`,
        checked_at: this.iso(),
      }
      this.db.prepare("update items set last_price = ?, seen_at = ? where id = ?").run(out.price, out.checked_at, id)
      this.snapshot(id, out.price)
      return out
    }
    // BigGo: search its own title again and take the offer with the same id.
    if (!seen) throw new ShopError(`${id} has not come up in a search yet. Search for it first.`)
    let offer
    try {
      offer = (await biggoSearch(this.http, seen.title.slice(0, 100), fresh)).find((o) => o.id === id)
    } catch (e) {
      throw new ShopError(`BigGo failed: ${errText(e)}`, { wait: e?.wait })
    }
    if (!offer) throw new ShopError(`BigGo no longer lists ${id}. The offer may be gone; search again.`)
    this.remember(offer)
    this.snapshot(id, offer.price)
    return {
      id,
      source: "biggo",
      store: offer.store,
      title: offer.title,
      price: offer.price,
      list_price: null,
      in_stock: null,
      stock: null,
      url: offer.url,
      checked_at: this.iso(),
      note: "BigGo's latest price. Open the shop page for stock and options.",
    }
  }

  /** Price history: the points the service recorded from searches, items and watch checks. */
  async history({ id, days = 90 }) {
    parseId(id)
    const d = Math.min(Math.max(Math.round(days), 7), 730)
    const seen = this.known(id)
    const since = new Date(this.now() - d * 86_400_000).toISOString()
    const points = this.db
      .prepare("select at, price from snapshots where item_id = ? and at >= ? order by at")
      .all(id, since)
    const notes = []
    if (!points.length) notes.push("No history yet. Every search, item call and watch check records a point.")
    else notes.push(`History starts at ${points[0].at.slice(0, 10)}, the first time the service saw this item.`)
    const prices = points.map((p) => p.price)
    return {
      id,
      title: seen?.title ?? id,
      days: d,
      current_price: seen?.last_price ?? prices.at(-1) ?? null,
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

  /** Watch an item: a notice comes when its price is at or under `below`. */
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
          ? this.text.alreadyUnder
          : this.text.checkedEvery(this.checkHours),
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
   * Check the watches that are due, and return every notice not yet acknowledged.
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
        if (e?.wait) {
          // The client held back, the site was not asked: this watch stays due for the next run.
          errors.push({ id: w.item_id, error: errText(e), deferred: true })
          continue
        }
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

  /** For the npm package: check what is due, list the watches and hand over each new notice once. */
  async checkAndList() {
    const { errors, notices } = await this.check()
    this.ack(notices.map((n) => n.id))
    const { watches } = await this.watches()
    return { watches, reached: notices, errors }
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
