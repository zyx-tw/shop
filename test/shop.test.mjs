// Every test runs against a fake fetch: no request leaves the machine.
import assert from "node:assert/strict"
import { test } from "node:test"
import { openDb } from "../lib/db.mjs"
import { Polite } from "../lib/http.mjs"
import { createServer } from "../lib/server.mjs"
import { Shop, similarity } from "../lib/shop.mjs"

const PCHOME_SEARCH = {
  TotalRows: 2,
  Prods: [
    { Id: "DRAH31-A900J9GWV", Name: "Samsung 三星 990 PRO 2TB NVMe M.2", Price: 16149, OriginPrice: 16990, isPChome: 1, ratingValue: 5, reviewCount: 120 },
    { Id: "DRAH31-A900J9GY8", Name: "Samsung 三星 990 PRO 含散熱片 2TB", Price: 16814, OriginPrice: 16814, isPChome: 1, ratingValue: 0, reviewCount: 0 },
  ],
}
const biggoItem = (nindex, oid, price, title, store, extra = {}) => ({
  nindex,
  oid,
  history_id: `${nindex}-${oid}`,
  price,
  title,
  store: { name: store },
  shop: { name: "" },
  purl: encodeURIComponent(`https://shop.example/${oid}`),
  is_ad: false,
  ...extra,
})
const BIGGO_SEARCH = {
  result: true,
  list: [
    biggoItem("tw_mall_shopeemall", "1.2", 15990, "三星 990 PRO 2TB 公司貨", "蝦皮商城", { shop: { name: "3C 專賣" } }),
    biggoItem("tw_ec_pchome24h", "DRAH31-A900J9GWV", 16149, "Samsung 三星 990 PRO 2TB NVMe M.2", "PChome 24h購物"),
    biggoItem("tw_pec_momoshop", "14533840", 16814, "【Samsung 三星】990 PRO 2TB", "momo購物網"),
    biggoItem("tw_pec_ybuy", "9", 17000, "990 PRO 2TB <b>SSD</b>", "Yahoo購物中心", { is_ad: true }),
    biggoItem("tw_pec_ybuy", "10", 1, "gone", "Yahoo購物中心", { is_expired: true }),
  ],
}
const history = (key, title, price, points) => ({
  [key]: { current_price: price, title, price_history: points.map(([x, y]) => ({ x, y })) },
})

function fakeFetch(routes) {
  const calls = []
  const fn = async (url, init = {}) => {
    calls.push({ url, init })
    for (const [match, reply] of routes) {
      if (url.includes(match)) {
        const r = typeof reply === "function" ? reply(url, init) : reply
        if (r instanceof Error) throw r
        const { status, body } = r && r.status ? r : { status: 200, body: r }
        return new Response(typeof body === "string" ? body : JSON.stringify(body), { status })
      }
    }
    return new Response("{}", { status: 404 })
  }
  fn.calls = calls
  return fn
}

function setup(routes, o = {}) {
  let now = Date.parse("2026-12-10T00:00:00Z")
  const clock = { now: () => now, tick: (ms) => (now += ms) }
  const fetch = fakeFetch(routes)
  const http = new Polite({ fetch, now: clock.now, sleep: async (ms) => clock.tick(ms), gapMs: 0, perMinute: 100, ...o })
  const shop = new Shop({ db: openDb(":memory:"), http, now: clock.now })
  return { shop, fetch, clock, http }
}

test("search merges both sources, prefers PChome direct and reports coverage", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", BIGGO_SEARCH],
  ])
  const r = await shop.search({ query: "990 pro 2tb" })
  assert.deepEqual(r.sources, { pchome: { ok: true, offers: 2 }, biggo: { ok: true, offers: 4 } })
  const ids = r.results.map((o) => o.id)
  assert.ok(ids.includes("pchome:DRAH31-A900J9GWV"))
  assert.ok(!ids.includes("biggo:tw_ec_pchome24h-DRAH31-A900J9GWV"), "BigGo's copy of a PChome product is dropped")
  assert.ok(!ids.includes("biggo:tw_pec_ybuy-10"), "an expired offer is dropped")
  const pc = r.results.find((o) => o.id === "pchome:DRAH31-A900J9GWV")
  assert.equal(pc.list_price, 16990)
  assert.equal(pc.url, "https://24h.pchome.com.tw/prod/DRAH31-A900J9GWV")
  const sp = r.results.find((o) => o.store === "蝦皮商城")
  assert.equal(sp.seller, "3C 專賣")
  assert.equal(sp.url, "https://shop.example/1.2")
  assert.equal(r.results.find((o) => o.id === "biggo:tw_pec_ybuy-9").title, "990 PRO 2TB SSD")
  assert.ok(r.notes.some((n) => n.startsWith("momo: 1 offers")))
  assert.ok(r.notes.some((n) => n.startsWith("Shopee: 1 offers")))
  assert.equal(r.results.at(-1).id, "biggo:tw_pec_ybuy-9", "an ad goes last")
  assert.equal(shop.known("pchome:DRAH31-A900J9GWV").biggo_key, "tw_ec_pchome24h-DRAH31-A900J9GWV")
})

test("search sorts by price and filters a range", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", BIGGO_SEARCH],
  ])
  const r = await shop.search({ query: "990 pro", sort: "price", max_price: 16200 })
  assert.deepEqual(
    r.results.map((o) => o.price),
    [15990, 16149],
  )
})

test("search says when momo is not covered", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", { result: true, list: [BIGGO_SEARCH.list[3]] }],
  ])
  const r = await shop.search({ query: "990 pro" })
  assert.ok(r.notes.some((n) => n.startsWith("momo: not covered")))
})

test("search answers from PChome when BigGo blocks, and says so", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", { status: 403, body: "<html>denied</html>" }],
  ])
  const r = await shop.search({ query: "990 pro" })
  assert.equal(r.results.length, 2)
  assert.equal(r.sources.biggo.ok, false)
  assert.match(r.sources.biggo.error, /HTTP 403/)
  assert.ok(r.notes.some((n) => n.startsWith("BigGo failed")))
})

test("search fails with both reasons when every source fails", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", new Error("ECONNRESET")],
    ["api.biggo.com", { status: 200, body: "not json" }],
  ])
  await assert.rejects(shop.search({ query: "x" }), /Every source failed\. PChome: network error.*BigGo: the answer was not JSON/)
})

test("a host that answers 403 pauses, then works again after the pause", async () => {
  let n = 0
  const { http, clock } = setup([["api.biggo.com", () => (n++ === 0 ? { status: 403, body: "no" } : { result: true, list: [] })]])
  await assert.rejects(http.json("biggo", "https://api.biggo.com/a"), /HTTP 403/)
  await assert.rejects(http.json("biggo", "https://api.biggo.com/a"), /paused until/)
  assert.equal(n, 1, "no request is sent while paused")
  clock.tick(121_000)
  assert.deepEqual(await http.json("biggo", "https://api.biggo.com/a"), { result: true, list: [] })
})

test("the client caches, keeps a per-minute cap and refuses a long wait", async () => {
  const { http, fetch } = setup([["api.biggo.com", { ok: 1 }]], { perMinute: 2, maxWaitMs: 5000 })
  await http.json("biggo", "https://api.biggo.com/a", { ttlMs: 600_000 })
  await http.json("biggo", "https://api.biggo.com/a", { ttlMs: 600_000 })
  assert.equal(fetch.calls.length, 1, "the second call is cached")
  await http.json("biggo", "https://api.biggo.com/b")
  await assert.rejects(http.json("biggo", "https://api.biggo.com/c"), /too many requests this minute/)
  assert.match(fetch.calls[0].init.headers["user-agent"], /^shop-mcp\//)
})

test("history drops a BigGo record of another product", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", { TotalRows: 1, Prods: [{ Id: "DYAJCH-1900JLHPE", Name: "Apple 蘋果 AirPods Pro 3", Price: 6599, OriginPrice: 6599 }] }],
    ["api.biggo.com", { result: true, list: [] }],
    ["extension.biggo.com", (u, init) => history(JSON.parse(init.body).item[0], "Samsung 機械鍵盤 256GB 珍珠白", 9360, [[1789131583000, 7040]])],
  ])
  await shop.search({ query: "airpods pro 3" })
  const h = await shop.history({ id: "pchome:DYAJCH-1900JLHPE" })
  assert.equal(h.points.length, 0)
  assert.ok(h.notes.some((n) => n.includes("different product")))
})

test("history keeps a matching BigGo record and its low and high", async () => {
  const key = "tw_mall_shopeemall-1.2"
  const day = 86_400_000
  const t0 = Date.parse("2026-12-10T00:00:00Z")
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", { TotalRows: 0 }],
    ["api.biggo.com", BIGGO_SEARCH],
    ["extension.biggo.com", history(key, "三星 990 PRO 2TB 公司貨", 15990, [[t0 - 200 * day, 12000], [t0 - 20 * day, 17990], [t0 - 2 * day, 15990]])],
  ])
  await shop.search({ query: "990" })
  const h = await shop.history({ id: `biggo:${key}`, days: 90 })
  assert.equal(h.points.length, 2, "a point older than 90 days is left out")
  assert.equal(h.low, 15990)
  assert.equal(h.high, 17990)
})

test("a watch fires once, Kilo acknowledges it, and it fires again after a rise", async () => {
  let price = 16149
  const { shop, clock } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", BIGGO_SEARCH],
    ["ecapi-cdn.pchome.com.tw", () => [{ Id: "DRAH31-A900J9GWV-000", Price: { M: 16990, P: price }, Qty: 5, ButtonType: "ForSale" }]],
  ])
  await shop.search({ query: "990" })
  const w = await shop.watch({ id: "pchome:DRAH31-A900J9GWV", below: 17000, note: "new SSD" })
  assert.equal(w.price_now, 16149)
  let c = await shop.check()
  assert.equal(c.checked, 1)
  assert.equal(c.notices.length, 1)
  assert.equal(c.notices[0].kind, "drop")
  assert.equal(c.notices[0].detail, "new SSD")
  assert.deepEqual(shop.ack([c.notices[0].id]), { acked: 1 })
  clock.tick(7 * 3_600_000)
  c = await shop.check()
  assert.equal(c.notices.length, 0, "a drop is told once")
  price = 18000
  clock.tick(7 * 3_600_000)
  await shop.check()
  price = 16500
  clock.tick(7 * 3_600_000)
  c = await shop.check()
  assert.equal(c.notices.length, 1, "after a rise above the target, the next drop is told")
  clock.tick(3_600_000)
  assert.equal((await shop.check()).checked, 0, "a watch is not checked before it is due")
})

test("a watch that fails 3 checks in a row makes a notice", async () => {
  let up = true
  const { shop, clock } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", BIGGO_SEARCH],
    ["ecapi-cdn.pchome.com.tw", () => (up ? [{ Id: "DRAH31-A900J9GWV-000", Price: { M: 1, P: 16149 }, Qty: 5, ButtonType: "ForSale" }] : { status: 502, body: "bad" })],
  ])
  await shop.search({ query: "990" })
  await shop.watch({ id: "pchome:DRAH31-A900J9GWV", below: 100 })
  up = false
  for (let i = 0; i < 3; i++) {
    clock.tick(2 * 3_600_000 + 1)
    await shop.check({ all: true })
  }
  const n = shop.pending()
  assert.equal(n.length, 1)
  assert.equal(n[0].kind, "failing")
  assert.match(n[0].detail, /HTTP 502|paused/)
})

test("ids are checked", async () => {
  const { shop } = setup([])
  await assert.rejects(shop.item({ id: "momo:123" }), /not an item id/)
  await assert.rejects(shop.item({ id: "pchome:../x" }), /not a PChome product id/)
  await assert.rejects(shop.unwatch({ id: "pchome:DRAH31-A900J9GWV" }), /No watch/)
})

test("titles compare by shared characters", () => {
  assert.ok(similarity("Apple 蘋果 AirPods Pro 3", "(Apple) AirPods Pro 3 藍牙耳機") > 0.5)
  assert.ok(similarity("Apple 蘋果 AirPods Pro 3", "Samsung 機械鍵盤 256GB 珍珠白") < 0.1)
})

test("HTTP: token, MCP tools and the check API", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", BIGGO_SEARCH],
  ])
  const server = createServer({ shop, token: "t0k", version: "test" })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  const base = `http://127.0.0.1:${server.address().port}`
  const post = (path, body, token = "t0k") =>
    fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200)
    assert.equal((await post("/mcp", {}, "")).status, 401)
    assert.equal((await post("/mcp", {}, "wrong")).status, 401)
    const list = await (await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })).json()
    assert.deepEqual(list.result.tools.map((t) => t.name).sort(), ["history", "item", "search", "unwatch", "watch", "watches"])
    const call = await (await post("/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search", arguments: { query: "990 pro" } } })).json()
    assert.equal(JSON.parse(call.result.content[0].text).sources.pchome.ok, true)
    const bad = await (await post("/mcp", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "item", arguments: { id: "nope" } } })).json()
    assert.equal(bad.result.isError, true)
    assert.deepEqual(await (await post("/api/check", {})).json(), { checked: 0, errors: [], notices: [] })
    assert.deepEqual(await (await post("/api/ack", { ids: [1] })).json(), { acked: 0 })
  } finally {
    server.close()
  }
})
