// The MCP tools. Each returns JSON text; a failure returns the cause and the fix as text.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"

const INSTRUCTIONS = `Shop compares prices across Taiwan online shops for one person. Prices are in TWD.
- search reads PChome 24h directly and BigGo, which covers Shopee Mall, momo, Yahoo, Coupang and many more shops. Every result has an id, the shop, the price and the shop's own url.
- Results are ranked by fit: model numbers, sizes and units in the query (5x20, 3A, XH2.54, EC11) must appear in a title. An empty list means no good match, not an error.
- Read "sources" and "notes" in every search: they say which source failed and whether momo, Shopee and Ruten were covered. Tell the person when a source was missing.
- Every tool returns structuredContent that fits its outputSchema, and the same JSON as text.
- item gives the current price of one id (PChome: sale price and stock). history gives the prices the service recorded for an id, with the low and high; it starts when the service first saw the item.
- watch tells Kilo when the price of an id is at or under a target; watches lists them; unwatch removes one.
- Shop never buys, logs in or touches a cart. Give the person the url and let them buy.
- Taobao, Tmall and 1688 are searched on demand by the zyx utils tool web_search (scope taobao: Taobao's signed-in search; scope shop: Google, no login), because they need a real browser. Use them when Taiwan shops have no good match, often for parts made in China. Never watch a Taobao item.
- Taobao uses mainland words: web_search converts the query from Taiwan words (螢幕 to 屏幕, 隨身碟 to U盘, 保險絲 to 保险丝) and returns titles in both. Pass model numbers and brand names as written; a brand may be spelled with other characters there (淘晶驰 for 陶晶馳). Prices come in CNY with an approximate TWD; shipping to Taiwan goes through 集運 at extra cost and days.`

// Every tool returns its result twice: as structuredContent, checked against its outputSchema,
// and as the same JSON in a text block for clients that read only text.
const text = (v) => ({ structuredContent: v, content: [{ type: "text", text: JSON.stringify(v, null, 2) }] })
const fail = (e) => ({ isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] })
const wrap = (fn) => async (a) => {
  try {
    return text(await fn(a))
  } catch (e) {
    return fail(e)
  }
}

const id = z.string().describe("An item id from search: pchome:<Id> or biggo:<key>.")

const N = z.number().nullable()
const S = z.string().nullable()
const offer = z.object({
  id: z.string().describe("pchome:<Id> or biggo:<key>; pass it to item, history or watch."),
  source: z.enum(["pchome", "biggo"]),
  store: z.string().describe("The shop, e.g. PChome 24h, momo購物網, 蝦皮商城, 露天拍賣."),
  seller: S.describe("The seller inside the shop, when shown."),
  title: z.string(),
  price: z.number().describe("TWD."),
  list_price: N,
  price_range: z.array(z.number()).nullable().describe("[low, high] when options differ in price."),
  shipping: N,
  rating: N,
  reviews: N,
  ad: z.boolean(),
  url: z.string().describe("The shop's own page for the offer."),
  relevance: z.number().describe("0 to 1: how well the title fits the query."),
  matched: z.array(z.string()).describe("Distinctive query words found in the title."),
})
const source = z.object({ ok: z.boolean(), offers: z.number().optional(), error: z.string().optional() })
const searchOut = {
  query: z.string(),
  results: z.array(offer).describe("Best fit first, or cheapest first with sort=price. Empty when nothing fits."),
  sources: z.object({ pchome: source, biggo: source }),
  notes: z.array(z.string()).describe("Failed sources, momo, Shopee and Ruten coverage, dropped offers. Tell the person."),
}
const itemOut = {
  id: z.string(),
  source: z.enum(["pchome", "biggo"]),
  store: z.string(),
  title: z.string(),
  price: z.number(),
  list_price: N,
  in_stock: z.boolean().nullable(),
  stock: N,
  url: z.string(),
  checked_at: z.string(),
  note: z.string().optional(),
}
const historyOut = {
  id: z.string(),
  title: z.string(),
  days: z.number(),
  current_price: N,
  low: N,
  high: N,
  points: z.array(z.object({ at: z.string(), price: z.number() })),
  notes: z.array(z.string()),
}
const watchRow = z.object({
  id: z.string(),
  below: z.number(),
  note: S,
  last_price: N,
  last_checked: S,
  waiting: z.boolean().describe("true: a notice comes when the price is at or under below."),
  failures: z.number(),
  last_error: S,
  title: z.string(),
})

/** @param {import("./shop.mjs").Shop} shop */
export function makeServer(shop, version = "dev") {
  const server = new McpServer({ name: "shop", version }, { instructions: INSTRUCTIONS })
  const read = { readOnlyHint: true, openWorldHint: true }

  server.registerTool(
    "search",
    {
      description:
        'Search PChome 24h and BigGo (Shopee, Ruten, momo, Yahoo, Coupang and more) at once, ranked by fit to the query; offers that match none of its model numbers or sizes are dropped. No good match: try Taobao through web_search scope=taobao, which converts Taiwan words to mainland ones. Example: {"query":"5x20 3A 保險絲","results":[{"id":"biggo:tw_bid_shopee-…","store":"蝦皮購物","title":"慢斷 5*20mm陶瓷保險絲管…","price":45,"relevance":0.92,"matched":["5x20","3a"],"url":"https://shopee.tw/…"}],"sources":{"pchome":{"ok":true,"offers":10},"biggo":{"ok":true,"offers":7}},"notes":["Dropped 10 offers whose titles match none of: 5x20, 3a."]}',
      inputSchema: {
        query: z.string().describe("What to look for, e.g. 'Samsung 990 PRO 2TB'."),
        limit: z.number().int().min(1).max(50).optional().describe("Offers to return. Default 20."),
        sort: z.enum(["relevance", "price"]).optional().describe("relevance (default) or price, lowest first."),
        min_price: z.number().optional().describe("Lowest price in TWD."),
        max_price: z.number().optional().describe("Highest price in TWD."),
      },
      outputSchema: searchOut,
      annotations: read,
    },
    wrap((a) => shop.search(a)),
  )
  server.registerTool(
    "item",
    {
      description:
        'Current price of one item. A PChome item also has its live stock. Example: {"id":"pchome:DRAH31-A900J9GWV","source":"pchome","store":"PChome 24h","title":"Samsung 990 PRO 2TB…","price":16149,"list_price":16999,"in_stock":true,"stock":5,"url":"https://24h.pchome.com.tw/prod/DRAH31-A900J9GWV","checked_at":"2026-12-10T12:19:14Z"}',
      inputSchema: { id },
      outputSchema: itemOut,
      annotations: read,
    },
    wrap((a) => shop.item(a)),
  )
  server.registerTool(
    "history",
    {
      description:
        'Price history of one item: the points the service recorded in searches, item calls and watch checks. Example: {"id":"pchome:DRAH31-A900J9GWV","title":"…","days":90,"current_price":16149,"low":16149,"high":16999,"points":[{"at":"2026-12-10T12:13:34Z","price":16999}],"notes":[]}',
      outputSchema: historyOut,
      inputSchema: { id, days: z.number().int().min(7).max(730).optional().describe("How far back. Default 90.") },
      annotations: read,
    },
    wrap((a) => shop.history(a)),
  )
  server.registerTool(
    "watch",
    {
      description:
        'Watch an item: Kilo is told when its price is at or under `below`. Watching the same id again changes the target. Example: {"watch":{"id":"pchome:DRAH31-A900J9GWV","below":15000,"waiting":true,…},"price_now":16149,"note":"Checked every 6 hours."}',
      outputSchema: { watch: watchRow, price_now: z.number(), note: z.string() },
      inputSchema: {
        id,
        below: z.number().positive().describe("Target price in TWD."),
        note: z.string().max(200).optional().describe("Why, in a few words, repeated in the notice."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    wrap((a) => shop.watch(a)),
  )
  server.registerTool(
    "watches",
    {
      description: 'List the watches with their target, last price and last check. Example: {"watches":[{"id":"pchome:…","below":15000,"last_price":16149,"waiting":true,"failures":0,"title":"…"}]}',
      inputSchema: {},
      outputSchema: { watches: z.array(watchRow) },
      annotations: { readOnlyHint: true },
    },
    wrap(() => shop.watches()),
  )
  server.registerTool(
    "unwatch",
    {
      description: 'Stop watching an item. Example: {"removed":"pchome:DRAH31-A900J9GWV"}',
      inputSchema: { id },
      outputSchema: { removed: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    wrap((a) => shop.unwatch(a)),
  )
  return server
}
