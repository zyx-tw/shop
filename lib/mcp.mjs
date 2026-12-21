// The MCP tools. Each returns JSON text; a failure returns the cause and the fix as text.
import { McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"

// The default texts are for the npm package on the person's own machine, with no account.
// The hosted service passes its own texts (lib/hosted.mjs), which the package does not ship.
const LOCAL = `Shop compares prices across Taiwan online shops. Prices are in TWD.
- search reads PChome 24h directly and BigGo, which covers Shopee Mall, momo, Yahoo, Coupang and many more shops. Every result has an id, the shop, the price and the shop's own url.
- Results are ranked by fit: model numbers, sizes and units in the query (5x20, 3A, XH2.54, EC11) must appear in a title; everyday words (LED, USB, Pro) only help the rank. An empty list means no good match, not an error.
- Accessories and third-party parts (cases, films, "fits ...") are marked accessory and come after the product. multi_option marks a listing whose price is its cheapest size or option: check the option before quoting it. unit_price is the price over the count in the title (10包, 2顆入): compare packs with it.
- Only PChome offers carry a rating. Read the shop page of an offer before recommending it.
- Read "sources" and "notes" in every search: they say which source failed and whether momo, Shopee and Ruten were covered. Tell the person when a source was missing.
- Every tool returns structuredContent that fits its outputSchema, and the same JSON as text.
- item gives the current price of one id (PChome: sale price and stock). history gives the prices this machine recorded for an id, with the low and high; it starts when it first saw the item.
- watch keeps a target price for an id. watches checks the watches that are due, lists them and returns "reached" for each one at or under its target since the last call: call it when a session starts and tell the person. Nothing runs while the MCP client is closed. unwatch removes one.
- Shop never buys, logs in or touches a cart. Give the person the url and let them buy.`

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
// Search results leave out what a source did not say (seller, list price, rating…).
const offer = z.object({
  id: z.string().describe("pchome:<Id> or biggo:<key>; pass it to item, history or watch."),
  source: z.enum(["pchome", "biggo"]),
  store: z.string().describe("The shop, e.g. PChome 24h, momo購物網, 蝦皮商城, 露天拍賣."),
  seller: z.string().optional().describe("The seller inside the shop, when shown."),
  title: z.string(),
  price: z.number().describe("TWD. With multi_option, the cheapest option's."),
  list_price: z.number().optional(),
  price_range: z.array(z.number()).optional().describe("[low, high] when options differ in price."),
  shipping: z.number().optional(),
  rating: z.number().optional(),
  reviews: z.number().optional(),
  ad: z.literal(true).optional().describe("Present when the source marks it as an ad."),
  url: z.string().describe("The shop's own product page for the offer."),
  count: z.number().optional().describe("Units one price buys, read from the title, e.g. 84 for 12包X7串."),
  unit: z.string().optional().describe("The unit of count, e.g. 包, 顆, 入, 件."),
  unit_price: z.number().optional().describe("price / count in TWD: compare packs of different sizes with it."),
  relevance: z.number().describe("0 to 1: how well the title fits the query."),
  matched: z.array(z.string()).describe("Query words found in the title."),
  accessory: z.literal(true).optional().describe("A case, film, stand or third-party part for the product, not the product. Ranked after the products."),
  multi_option: z.literal(true).optional().describe("The listing offers several sizes or options; price is its cheapest option, maybe not the one asked for."),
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

const notice = z.object({
  id: z.number(),
  kind: z.enum(["drop", "failing"]).describe("drop: at or under the target. failing: 3 checks in a row failed."),
  item_id: z.string(),
  title: z.string(),
  price: N,
  below: z.number(),
  url: z.string(),
  detail: z.string().describe("The watch note, or the error for failing."),
  at: z.string(),
})
const checkError = z.object({ id: z.string(), error: z.string(), deferred: z.boolean().optional() })

/**
 * @param {import("./shop.mjs").Shop} shop
 * @param {string} [version]
 * @param {{instructions: string, searchMore: string, watchLead: string}} [hosted] the hosted service's texts; none for the npm package
 */
export function makeServer(shop, version = "dev", hosted = null) {
  const local = !hosted
  const server = new McpServer({ name: "shop", version }, { instructions: hosted?.instructions ?? LOCAL })
  const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: true }
  // Inputs are strict objects, so a call with an argument the tool does not define is refused.
  const tool = (name, { inputSchema, outputSchema, ...rest }, fn) =>
    server.registerTool(name, { ...rest, inputSchema: z.strictObject(inputSchema), outputSchema: z.object(outputSchema) }, fn)

  tool(
    "search",
    {
      title: "Search shops",
      description:
        'Search PChome 24h and BigGo (Shopee, Ruten, momo, Yahoo, Coupang and more) at once, ranked by fit to the query; offers that match none of its model numbers or sizes are dropped, and accessories come after the product. ' +
        (hosted?.searchMore ?? "") +
        'Example: {"query":"5x20 3A 保險絲","results":[{"id":"biggo:tw_bid_shopee-…","store":"蝦皮購物","title":"慢斷 5*20mm陶瓷保險絲管…","price":45,"relevance":0.92,"matched":["5x20","3a"],"url":"https://shopee.tw/…"}],"sources":{"pchome":{"ok":true,"offers":10},"biggo":{"ok":true,"offers":7}},"notes":["Dropped 10 offers whose titles match none of: 5x20, 3a."]}',
      inputSchema: {
        query: z.string().describe("What to look for, e.g. 'Samsung 990 PRO 2TB'."),
        limit: z.number().int().min(1).max(50).optional().describe("Offers to return. Default 8."),
        sort: z.enum(["relevance", "price"]).optional().describe("relevance (default) or price, lowest first."),
        min_price: z.number().optional().describe("Lowest price in TWD."),
        max_price: z.number().optional().describe("Highest price in TWD."),
      },
      outputSchema: searchOut,
      annotations: read,
    },
    wrap((a) => shop.search(a)),
  )
  tool(
    "item",
    {
      title: "Read an item",
      description:
        'Current price of one item. A PChome item also has its live stock. Example: {"id":"pchome:DRAH31-A900J9GWV","source":"pchome","store":"PChome 24h","title":"Samsung 990 PRO 2TB…","price":16149,"list_price":16999,"in_stock":true,"stock":5,"url":"https://24h.pchome.com.tw/prod/DRAH31-A900J9GWV","checked_at":"2026-12-10T12:19:14Z"}',
      inputSchema: { id },
      outputSchema: itemOut,
      annotations: read,
    },
    wrap((a) => shop.item(a)),
  )
  tool(
    "history",
    {
      title: "Price history",
      description:
        'Price history of one item: the points the service recorded in searches, item calls and watch checks. Example: {"id":"pchome:DRAH31-A900J9GWV","title":"…","days":90,"current_price":16149,"low":16149,"high":16999,"points":[{"at":"2026-12-10T12:13:34Z","price":16999}],"notes":[]}',
      outputSchema: historyOut,
      inputSchema: { id, days: z.number().int().min(7).max(730).optional().describe("How far back. Default 90.") },
      annotations: read,
    },
    wrap((a) => shop.history(a)),
  )
  tool(
    "watch",
    {
      title: "Watch a price",
      description:
        (hosted?.watchLead ?? "Watch an item: the watches tool reports when its price is at or under `below`. ") +
        'Watching the same id again changes the target. Example: {"watch":{"id":"pchome:DRAH31-A900J9GWV","below":15000,"waiting":true,…},"price_now":16149,"note":"Checked every 6 hours."}',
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
  tool(
    "watches",
    {
      title: "List watches",
      description: local
        ? 'Check the watches that are due, then list them with their target, last price and last check. "reached" holds each watch at or under its target since the last call, once. Example: {"watches":[{"id":"pchome:…","below":15000,"last_price":14900,"waiting":false,"failures":0,"title":"…"}],"reached":[{"kind":"drop","item_id":"pchome:…","price":14900,"below":15000,"url":"https://24h.pchome.com.tw/prod/…"}]}'
        : 'List the watches with their target, last price and last check. Example: {"watches":[{"id":"pchome:…","below":15000,"last_price":16149,"waiting":true,"failures":0,"title":"…"}]}',
      inputSchema: {},
      outputSchema: local ? { watches: z.array(watchRow), reached: z.array(notice), errors: z.array(checkError) } : { watches: z.array(watchRow) },
      annotations: local
        ? { readOnlyHint: false, destructiveHint: false, openWorldHint: true }
        : { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    wrap(() => (local ? shop.checkAndList() : shop.watches())),
  )
  tool(
    "unwatch",
    {
      title: "Stop watching",
      description: 'Stop watching an item. Example: {"removed":"pchome:DRAH31-A900J9GWV"}',
      inputSchema: { id },
      outputSchema: { removed: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    wrap((a) => shop.unwatch(a)),
  )
  return server
}
