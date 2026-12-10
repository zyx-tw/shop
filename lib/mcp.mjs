// The MCP tools. Each returns JSON text; a failure returns the cause and the fix as text.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"

const INSTRUCTIONS = `Shop compares prices across Taiwan online shops for one person. Prices are in TWD.
- search reads PChome 24h directly and BigGo, which covers Shopee Mall, momo, Yahoo, Coupang and many more shops. Every result has an id, the shop, the price and the shop's own url.
- Read "sources" and "notes" in every search: they say which source failed and whether momo or Shopee was covered. Tell the person when a source was missing.
- item gives the current price of one id (PChome: sale price and stock). history gives the prices the service recorded for an id, with the low and high; it starts when the service first saw the item.
- watch tells Kilo when the price of an id is at or under a target; watches lists them; unwatch removes one.
- Shop never buys, logs in or touches a cart. Give the person the url and let them buy.
- Taobao is not here: use web_search with scope taobao for it.`

const text = (v) => ({ content: [{ type: "text", text: JSON.stringify(v, null, 2) }] })
const fail = (e) => ({ isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] })
const wrap = (fn) => async (a) => {
  try {
    return text(await fn(a))
  } catch (e) {
    return fail(e)
  }
}

const id = z.string().describe("An item id from search: pchome:<Id> or biggo:<key>.")

/** @param {import("./shop.mjs").Shop} shop */
export function makeServer(shop, version = "dev") {
  const server = new McpServer({ name: "shop", version }, { instructions: INSTRUCTIONS })
  const read = { readOnlyHint: true, openWorldHint: true }

  server.registerTool(
    "search",
    {
      description: "Search PChome 24h and BigGo (Shopee Mall, momo, Yahoo, Coupang and more) at once. Returns offers with id, shop, seller, title, price, rating and url, plus which sources answered.",
      inputSchema: {
        query: z.string().describe("What to look for, e.g. 'Samsung 990 PRO 2TB'."),
        limit: z.number().int().min(1).max(50).optional().describe("Offers to return. Default 20."),
        sort: z.enum(["relevance", "price"]).optional().describe("relevance (default) or price, lowest first."),
        min_price: z.number().optional().describe("Lowest price in TWD."),
        max_price: z.number().optional().describe("Highest price in TWD."),
      },
      annotations: read,
    },
    wrap((a) => shop.search(a)),
  )
  server.registerTool(
    "item",
    {
      description: "Current price of one item. A PChome item also has its live stock.",
      inputSchema: { id },
      annotations: read,
    },
    wrap((a) => shop.item(a)),
  )
  server.registerTool(
    "history",
    {
      description: "Price history of one item: the points the service recorded in searches, item calls and watch checks, with the low and the high.",
      inputSchema: { id, days: z.number().int().min(7).max(730).optional().describe("How far back. Default 90.") },
      annotations: read,
    },
    wrap((a) => shop.history(a)),
  )
  server.registerTool(
    "watch",
    {
      description: "Watch an item: Kilo is told when its price is at or under `below`. Watching the same id again changes the target.",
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
    { description: "List the watches with their target, last price and last check.", inputSchema: {}, annotations: { readOnlyHint: true } },
    wrap(() => shop.watches()),
  )
  server.registerTool(
    "unwatch",
    { description: "Stop watching an item.", inputSchema: { id }, annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true } },
    wrap((a) => shop.unwatch(a)),
  )
  return server
}
