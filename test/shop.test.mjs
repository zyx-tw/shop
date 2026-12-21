// Every test runs against a fake fetch: no request leaves the machine.
import assert from "node:assert/strict"
import { test } from "node:test"
import { openDb } from "../lib/db.mjs"
import { Polite } from "../lib/http.mjs"
import { createServer } from "../lib/server.mjs"
import { checkMcpStandard } from "./mcp-standard.mjs"
import { Shop } from "../lib/shop.mjs"
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "@modelcontextprotocol/client"
import { InMemoryTransport } from "@modelcontextprotocol/server"
import { dataDir } from "../lib/datadir.mjs"
import { makeServer } from "../lib/mcp.mjs"
import { HOSTED_MCP, HOSTED_TEXT } from "../lib/hosted.mjs"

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
// PChome's search, with the price of one product set by the test.
const pchomeWith = (get) => () => ({ ...PCHOME_SEARCH, Prods: PCHOME_SEARCH.Prods.map((p) => (p.Id === "DRAH31-A900J9GWV" ? { ...p, Price: get() } : p)) })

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
  const { local = false, ...rest } = o
  const http = new Polite({ fetch, now: clock.now, sleep: async (ms) => clock.tick(ms), gapMs: 0, perMinute: 100, ...rest })
  const shop = new Shop({ db: openDb(":memory:"), http, now: clock.now, text: local ? {} : HOSTED_TEXT })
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

test("a watch fires once, Kilo acknowledges it, and it fires again after a rise", async () => {
  let price = 16149
  const { shop, clock } = setup([
    ["ecshweb.pchome.com.tw", pchomeWith(() => price)],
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

test("a check the client holds back is not a failure and stays due", async () => {
  const { shop, fetch } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", BIGGO_SEARCH],
  ])
  await shop.search({ query: "990" })
  await shop.watch({ id: "biggo:tw_pec_momoshop-14533840", below: 100 })
  const before = fetch.calls.length
  Object.assign(shop.http.host("api.biggo.com"), { pauseUntil: 8.64e15, reason: "HTTP 429" })
  for (let i = 0; i < 4; i++) {
    const r = await shop.check({ all: true })
    assert.equal(r.errors[0].deferred, true)
  }
  assert.equal(fetch.calls.length, before)
  assert.equal(shop.pending().length, 0)
  const [w] = (await shop.watches()).watches
  assert.equal(w.failures, 0)
  assert.equal(w.last_checked, null)
})

test("a PChome item has the sale price from search and the regular price from the button endpoint", async () => {
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", BIGGO_SEARCH],
    ["ecapi-cdn.pchome.com.tw", [{ Id: "DRAH31-A900J9GWV-000", Price: { M: 22459, P: 16999 }, Qty: 5, ButtonType: "ForSale" }]],
  ])
  const it = await shop.item({ id: "pchome:DRAH31-A900J9GWV" })
  assert.equal(it.price, 16149)
  assert.equal(it.list_price, 16999)
  assert.equal(it.in_stock, true)
  assert.equal(it.stock, 5)
})

test("a BigGo item searches its title again for the price", async () => {
  let price = 16814
  const { shop, fetch } = setup([
    ["ecshweb.pchome.com.tw", PCHOME_SEARCH],
    ["api.biggo.com", () => ({ ...BIGGO_SEARCH, list: BIGGO_SEARCH.list.map((x) => (x.oid === "14533840" ? { ...x, price } : x)) })],
  ])
  await assert.rejects(shop.item({ id: "biggo:tw_pec_momoshop-14533840" }), /Search for it first/)
  await shop.search({ query: "990" })
  price = 15999
  const it = await shop.item({ id: "biggo:tw_pec_momoshop-14533840" }, true)
  assert.equal(it.price, 15999)
  assert.equal(it.store, "momo購物網")
  assert.match(fetch.calls.at(-1).url, /search\/%E3%80%90Samsung/)
  await assert.rejects(shop.item({ id: "biggo:tw_pec_momoshop-999" }), /has not come up/)
})

test("history is the points the service recorded", async () => {
  let price = 16149
  const { shop, clock } = setup([
    ["ecshweb.pchome.com.tw", pchomeWith(() => price)],
    ["api.biggo.com", BIGGO_SEARCH],
  ])
  const empty = await shop.history({ id: "pchome:DRAH31-A900J9GWV" })
  assert.equal(empty.points.length, 0)
  await shop.search({ query: "990" })
  clock.tick(2 * 3_600_000)
  price = 15500
  await shop.search({ query: "990 pro" })
  const h = await shop.history({ id: "pchome:DRAH31-A900J9GWV", days: 30 })
  assert.deepEqual(h.points.map((p) => p.price), [16149, 15500])
  assert.equal(h.low, 15500)
  assert.equal(h.high, 16149)
})

test("search drops a repeated offer and odd characters in titles", async () => {
  const twice = biggoItem("tw_pec_ybuy", "77", 100, "\uFFFCSwitch 2\u0007 主機", "Yahoo購物中心")
  const { shop } = setup([
    ["ecshweb.pchome.com.tw", { TotalRows: 0 }],
    ["api.biggo.com", { result: true, list: [twice, { ...twice, is_ad: true }] }],
  ])
  const r = await shop.search({ query: "switch" })
  assert.equal(r.results.length, 1)
  assert.equal(r.results[0].title, "Switch 2 主機")
})

test("ids are checked", async () => {
  const { shop } = setup([])
  await assert.rejects(shop.item({ id: "momo:123" }), /not an item id/)
  await assert.rejects(shop.item({ id: "pchome:../x" }), /not a PChome product id/)
  await assert.rejects(shop.unwatch({ id: "pchome:DRAH31-A900J9GWV" }), /No watch/)
})

test("MCP standard: both eras, no echoed version, strict tools, a 401 challenge", async () => {
  const { shop } = setup([])
  const server = createServer({ shop, token: "t0k", version: "1.2.3" })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`
    await checkMcpStandard({ url, token: "t0k", realm: "shop", version: "1.2.3", readOnly: "watches" })
  } finally {
    server.close()
  }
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
    assert.ok(list.result.tools.every((t) => t.outputSchema?.type === "object"), "every tool declares an outputSchema")
    let n = 10
    const tool = async (name, args) => {
      const r = await (await post("/mcp", { jsonrpc: "2.0", id: n++, method: "tools/call", params: { name, arguments: args } })).json()
      assert.equal(r.result.isError, undefined, `${name}: ${r.result.content?.[0]?.text ?? JSON.stringify(r.error)}`)
      assert.deepEqual(JSON.parse(r.result.content[0].text), r.result.structuredContent)
      return r.result.structuredContent
    }
    const found = await tool("search", { query: "990 pro" })
    assert.equal(found.sources.pchome.ok, true)
    assert.ok(found.results.every((o) => o.matched.length > 0))
    await tool("item", { id: "biggo:tw_pec_momoshop-14533840" })
    await tool("history", { id: "biggo:tw_pec_momoshop-14533840" })
    await tool("watch", { id: "biggo:tw_pec_momoshop-14533840", below: 100 })
    assert.equal((await tool("watches", {})).watches.length, 1)
    assert.deepEqual(await tool("unwatch", { id: "biggo:tw_pec_momoshop-14533840" }), { removed: "biggo:tw_pec_momoshop-14533840" })
    const bad = await (await post("/mcp", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "item", arguments: { id: "nope" } } })).json()
    assert.equal(bad.result.isError, true)
    assert.deepEqual(await (await post("/api/check", {})).json(), { checked: 0, errors: [], notices: [] })
    assert.deepEqual(await (await post("/api/ack", { ids: [1] })).json(), { acked: 0 })
  } finally {
    server.close()
  }
})

const WATCH_ROUTES = (get) => [
  ["ecshweb.pchome.com.tw", pchomeWith(get)],
  ["api.biggo.com", BIGGO_SEARCH],
  ["ecapi-cdn.pchome.com.tw", () => [{ Id: "DRAH31-A900J9GWV-000", Price: { M: 16990, P: get() }, Qty: 5, ButtonType: "ForSale" }]],
]

test("local: the watches tool checks what is due and reports a drop once", async () => {
  let price = 16149
  const { shop, clock } = setup(WATCH_ROUTES(() => price), { local: true })
  const w = await shop.watch({ id: "pchome:DRAH31-A900J9GWV", below: 16000 })
  assert.match(w.note, /watches tool/)
  assert.doesNotMatch(w.note, /Kilo/)
  price = 15500
  let r = await shop.checkAndList()
  assert.equal(r.reached.length, 1)
  assert.equal(r.reached[0].price, 15500)
  assert.equal(r.watches[0].last_price, 15500)
  clock.tick(7 * 3_600_000)
  r = await shop.checkAndList()
  assert.equal(r.reached.length, 0, "a drop is reported once")
})

const connect = async (local) => {
  const { shop } = setup(WATCH_ROUTES(() => 16149), { local })
  const client = new Client({ name: "test", version: "0" })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await makeServer(shop, "test", local ? null : HOSTED_MCP).connect(a)
  await client.connect(b)
  return client
}

test("local: the instructions and tools never mention Kilo or Taobao; hosted keeps them", async () => {
  const local = await connect(true)
  const hosted = await connect(false)
  const l = JSON.stringify([local.getInstructions(), await local.listTools()])
  const h = JSON.stringify([hosted.getInstructions(), await hosted.listTools()])
  assert.deepEqual(l.match(/Kilo|Taobao|web_search|zyx/gi), null)
  assert.match(h, /Kilo/)
  assert.match(h, /web_search/)
  const r = await local.callTool({ name: "watches", arguments: {} })
  assert.deepEqual(r.structuredContent, { watches: [], reached: [], errors: [] })
})

test("local: the data directory is fixed per person and SHOP_DATA moves it", () => {
  assert.equal(dataDir({ SHOP_DATA: "/x" }, "linux", "/h"), "/x")
  assert.equal(dataDir({}, "linux", "/h"), "/h/.local/share/zyx-tw-shop")
  assert.equal(dataDir({ XDG_DATA_HOME: "/d" }, "linux", "/h"), "/d/zyx-tw-shop")
  assert.equal(dataDir({}, "darwin", "/h"), "/h/Library/Application Support/zyx-tw-shop")
  assert.match(dataDir({ LOCALAPPDATA: "C:\\L" }, "win32", "C:\\h"), /zyx-tw-shop$/)
})

test("local: the npm bin speaks MCP on stdio and writes nothing else to stdout", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shop-bin-"))
  const bin = new URL("../bin/shop-mcp.mjs", import.meta.url).pathname
  const child = spawn(process.execPath, [bin], { env: { ...process.env, SHOP_DATA: dir }, stdio: ["pipe", "pipe", "pipe"] })
  let out = ""
  child.stdout.on("data", (d) => (out += d))
  const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n")
  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } })
  send({ method: "notifications/initialized" })
  send({ id: 2, method: "tools/list" })
  const deadline = Date.now() + 10_000
  while (!out.includes('"id":2') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50))
  child.stdin.end()
  await new Promise((r) => child.on("close", r))
  const lines = out.trim().split("\n").map((l) => JSON.parse(l))
  const tools = lines.find((m) => m.id === 2).result.tools.map((t) => t.name).sort()
  assert.deepEqual(tools, ["history", "item", "search", "unwatch", "watch", "watches"])
  assert.ok(fs.existsSync(path.join(dir, "shop.db")), "the database is in SHOP_DATA")
  fs.rmSync(dir, { recursive: true })
})

// The 12-11 review (https://dev.zyx.tw/shop-review-1211): an everyday word emptied a
// search, cases came before the product, a 1TB price passed for 2TB and Coupang links
// went to the App Store.
const fitSearch = (list, prods = []) =>
  setup([
    ["ecshweb.pchome.com.tw", { TotalRows: prods.length, Prods: prods }],
    ["api.biggo.com", { result: true, list }],
  ]).shop

test("search: an everyday Latin word is not a model number", async () => {
  const shop = fitSearch([
    biggoItem("tw_pec_coupang", "1", 50, "透明燈泡串燈 遙控防水電池款 房間佈置", "酷澎 Coupang"),
    biggoItem("tw_pec_ybuy", "2", 229, "LED聖誕燈串600cm 小星星圓球燈 耶誕燈泡串裝飾氛圍燈", "Yahoo購物中心"),
    biggoItem("tw_pec_ybuy", "3", 99, "香Q豆絲250g", "Yahoo購物中心"),
  ])
  const r = await shop.search({ query: "LED 燈泡串燈 透明 房間" })
  assert.deepEqual(r.results.map((o) => o.id), ["biggo:tw_pec_coupang-1", "biggo:tw_pec_ybuy-2"])
})

test("search: when nothing fits a long query, it searches its longest Chinese run once", async () => {
  const lights = biggoItem("tw_pec_ybuy", "1", 199, "LED 燈泡串燈 10米", "Yahoo購物中心")
  const { shop, fetch } = setup([
    ["ecshweb.pchome.com.tw", (url) => (new URL(url).searchParams.get("q") === "燈泡串燈" ? { TotalRows: 0 } : { TotalRows: 1, Prods: [{ Id: "DXAB12-A900AAAAA", Name: "台塑 垃圾袋 透明", Price: 99 }] })],
    ["api.biggo.com", (url) => (decodeURIComponent(url).includes("/燈泡串燈/") ? { result: true, list: [lights] } : { result: true, list: [] })],
  ])
  const r = await shop.search({ query: "LED 燈泡串燈 透明 房間" })
  assert.deepEqual(r.results.map((o) => o.id), ["biggo:tw_pec_ybuy-1"])
  assert.ok(r.notes.some((n) => n.includes('searched "燈泡串燈"')), r.notes.join("\n"))
  assert.equal(fetch.calls.length, 4)
})

test("search: the product comes before its cases, and an all-accessory answer says so", async () => {
  const shop = fitSearch([
    biggoItem("tw_pec_coupang", "1", 44, "AirPods Pro 2 耳機保護套 附掛勾", "酷澎 Coupang"),
    biggoItem("tw_pec_ybuy", "2", 6990, "Apple AirPods Pro 2 USB-C", "Yahoo購物中心"),
    biggoItem("tw_pec_ybuy", "3", 406, "適用 Oral-B 歐樂B 電動牙刷刷頭", "Yahoo購物中心"),
  ])
  for (const sort of ["relevance", "price"]) {
    const r = await shop.search({ query: "AirPods Pro 2", sort })
    assert.equal(r.results[0].id, "biggo:tw_pec_ybuy-2", sort)
    assert.equal(r.results[1].accessory, true)
    assert.equal(r.results[0].accessory, undefined)
  }
  const only = await shop.search({ query: "Oral-B 刷頭" })
  assert.equal(only.results[0].accessory, true)
  assert.ok(only.notes.some((n) => n.startsWith("Every match is an accessory")), only.notes.join("\n"))
  // A query that asks for the accessory gets it as a product.
  const cases = await shop.search({ query: "AirPods Pro 2 保護套" })
  assert.equal(cases.results.find((o) => o.id === "biggo:tw_pec_coupang-1").accessory, undefined)
})

test("search: a listing of several sizes is marked and sorts after exact prices", async () => {
  const shop = fitSearch([
    biggoItem("tw_pec_ybuy", "1", 9650, "SAMSUNG 三星 990 PRO 1TB 2TB 4TB SSD", "Yahoo購物中心"),
    biggoItem("tw_pec_ybuy", "2", 15990, "三星 990 PRO 2TB 公司貨", "Yahoo購物中心"),
    biggoItem("tw_pec_ybuy", "3", 15000, "990 PRO 2TB 散熱片版", "Yahoo購物中心", { price_range_min: 15000, price_range_max: 17000 }),
  ])
  const r = await shop.search({ query: "990 PRO 2TB", sort: "price" })
  // The 2TB at 15,990 first, though the 1TB/2TB/4TB listing shows 9,650.
  assert.deepEqual(r.results.map((o) => o.id), ["biggo:tw_pec_ybuy-2", "biggo:tw_pec_ybuy-1", "biggo:tw_pec_ybuy-3"])
  assert.equal(r.results[0].multi_option, undefined)
  assert.equal(r.results[1].multi_option, true)
  assert.equal(r.results[2].multi_option, true)
  assert.deepEqual(r.results[2].price_range, [15000, 17000])
  assert.ok(r.notes.some((n) => n.startsWith("multi_option")), r.notes.join("\n"))
})

test("search: results leave out empty fields and default to 8", async () => {
  const list = Array.from({ length: 12 }, (_, i) => biggoItem("tw_pec_ybuy", String(i), 100 + i, `990 PRO 2TB 第${i}家`, "Yahoo購物中心"))
  const r = await fitSearch(list).search({ query: "990 PRO 2TB" })
  assert.equal(r.results.length, 8)
  for (const o of r.results) {
    for (const [k, v] of Object.entries(o)) assert.notEqual(v, null, k)
    assert.ok(!("ad" in o) && !("seller" in o) && !("rating" in o), Object.keys(o).join(","))
  }
})

test("search: a Coupang app link becomes its product page", async () => {
  const deep = encodeURIComponent("coupang://product?pId=735257309364250&itemId=735257309233181&vendorItemId=735257309331477")
  const purl = `https://coupang.onelink.me/yowQ?pageKey=735257309364250&itemId=735257309233181&pid=coupang_partners&c=AF1&deep_link_value=${deep}`
  const shop = fitSearch([biggoItem("tw_pec_coupang", "735257309364250", 50, "透明燈泡串燈", "酷澎 Coupang", { purl })])
  const r = await shop.search({ query: "燈泡串燈" })
  assert.equal(r.results[0].url, "https://www.tw.coupang.com/products/735257309364250?itemId=735257309233181&vendorItemId=735257309331477")
})

test("search: unit price for packs, no unit price for a choice of sizes, a note on ratings", async () => {
  const shop = fitSearch([
    biggoItem("tw_pec_ybuy", "1", 115, "情人 抽取式衛生紙(100抽x10包/串)", "Yahoo購物中心"),
    biggoItem("tw_pec_ybuy", "2", 799, "BOXMAN 抽取式衛生紙150抽12包X7串/箱", "Yahoo購物中心"),
    biggoItem("tw_pec_ybuy", "3", 99, "抽取式衛生紙 1包 3包 6包", "Yahoo購物中心"),
    biggoItem("tw_pec_ybuy", "4", 60, "425016→350260 現貨【no】抽取式衛生紙 2包", "Yahoo購物中心"),
  ])
  const r = await shop.search({ query: "抽取式衛生紙" })
  const by = Object.fromEntries(r.results.map((o) => [o.id, o]))
  assert.equal(by["biggo:tw_pec_ybuy-1"].unit_price, 11.5)
  assert.deepEqual([by["biggo:tw_pec_ybuy-2"].count, by["biggo:tw_pec_ybuy-2"].unit], [84, "包"])
  assert.equal(by["biggo:tw_pec_ybuy-3"].unit_price, undefined)
  assert.equal(by["biggo:tw_pec_ybuy-4"].title, "現貨【no】抽取式衛生紙 2包")
  assert.ok(r.notes.some((n) => n.startsWith("unit_price")), r.notes.join("\n"))
  assert.ok(r.notes.some((n) => n.startsWith("4 of 4 offers have no rating")), r.notes.join("\n"))
})
