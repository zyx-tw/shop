// The hosted service's wording (shop.zyx.tw): Kilo hears about drops and Taobao goes through
// the zyx utils tool web_search. The npm package does not ship this file.
export const HOSTED_MCP = {
  instructions: `Shop compares prices across Taiwan online shops for one person. Prices are in TWD.
- search reads PChome 24h directly and BigGo, which covers Shopee Mall, momo, Yahoo, Coupang and many more shops. Every result has an id, the shop, the price and the shop's own url.
- Results are ranked by fit: model numbers, sizes and units in the query (5x20, 3A, XH2.54, EC11) must appear in a title; everyday words (LED, USB, Pro) only help the rank. An empty list means no good match, not an error.
- Accessories and third-party parts (cases, films, "fits ...") are marked accessory and come after the product. multi_option marks a listing whose price is its cheapest size or option: check the option before quoting it. unit_price is the price over the count in the title (10包, 2顆入): compare packs with it.
- Only PChome offers carry a rating. Read the shop page of an offer before recommending it. Read it with the zyx utils tool web_shop.
- Read "sources" and "notes" in every search: they say which source failed and whether momo, Shopee and Ruten were covered. Tell the person when a source was missing.
- Every tool returns structuredContent that fits its outputSchema, and the same JSON as text.
- item gives the current price of one id (PChome: sale price and stock). history gives the prices the service recorded for an id, with the low and high; it starts when the service first saw the item.
- watch tells Kilo when the price of an id is at or under a target; watches lists them; unwatch removes one.
- Shop never buys, logs in or touches a cart. Give the person the url and let them buy.
- Ordinary Shopee sellers are few in BigGo. When the Shopee note says none or few, also call the zyx utils tool web_search with scope=shopee: Shopee listings through Google, no login, with price, rating and reviews.
- Taobao, Tmall and 1688 are searched on demand by the zyx utils tool web_search (scope taobao: Taobao's signed-in search; scope shop: Google, no login), because they need a real browser. Use them when Taiwan shops have no good match, often for parts made in China. Never watch a Taobao item.
- Taobao uses mainland words: web_search converts the query from Taiwan words (螢幕 to 屏幕, 隨身碟 to U盘, 保險絲 to 保险丝) and returns titles in both. Pass model numbers and brand names as written; a brand may be spelled with other characters there (淘晶驰 for 陶晶馳). Prices come in CNY with an approximate TWD; shipping to Taiwan goes through 集運 at extra cost and days.`,
  searchMore: "No good match: try Taobao through web_search scope=taobao, which converts Taiwan words to mainland ones. ",
  watchLead: "Watch an item: Kilo is told when its price is at or under `below`. ",
}

export const HOSTED_TEXT = {
  noMatch: "No good match in Taiwan shops. Check the model number, or look on Taobao for parts made in China.",
  alreadyUnder: "The price is already at or under the target: the next check tells Kilo.",
  checkedEvery: (h) => `Checked every ${h} hours.`,
}
