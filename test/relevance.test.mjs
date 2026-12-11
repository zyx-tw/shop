// The 6 queries an owner asked for parts of a vacuum controller, with the answers
// PChome and BigGo gave on 2026-12-10 (test/six.json). PChome's fuzzy search returned
// SD cards, hats and food for them; the real matches came from BigGo.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { openDb } from "../lib/db.mjs"
import { Polite } from "../lib/http.mjs"
import { hasWord, parseQuery, score, unitCount } from "../lib/relevance.mjs"
import { Shop } from "../lib/shop.mjs"

const SIX = JSON.parse(readFileSync(new URL("./six.json", import.meta.url), "utf8"))

function shopFor(answers) {
  const fetch = async (url) => {
    const u = new URL(url)
    if (u.host === "ecshweb.pchome.com.tw") return Response.json(answers[u.searchParams.get("q")].pchome)
    const q = decodeURIComponent(u.pathname.split("/")[5])
    return Response.json(answers[q].biggo)
  }
  const http = new Polite({ fetch, sleep: async () => {}, gapMs: 0, perMinute: 100 })
  return new Shop({ db: openDb(":memory:"), http })
}

// For each query: words every kept title must hold, and titles that must not come back.
const EXPECT = {
  "TJC8048X550_011R": { kept: 0, gone: ["記憶卡", "螢幕", "Kobo TJC"] },
  "5x20 3A 慢熔 保險絲": { min: 7, top: "保險絲", gone: ["豆絲", "木瓜絲", "SR-369"] },
  "2.4G IPEX 天線": { min: 25, top: "IPEX", gone: ["天幕", "口罩", "CB天線"] },
  "XH2.54 4P 雙頭線": { min: 23, top: "XH2.54" },
  "EC11 旋鈕帽": { min: 11, top: "EC11", gone: ["棒球帽", "漁夫帽", "Beanie"] },
  "M3 螺絲": { min: 25, top: "M3" },
}

for (const [q, want] of Object.entries(EXPECT)) {
  test(`relevance: ${q}`, async () => {
    const r = await shopFor(SIX).search({ query: q, limit: 50 })
    const titles = r.results.map((o) => o.title)
    if ("kept" in want) assert.equal(titles.length, want.kept, titles.join("\n"))
    if (want.min) assert.ok(titles.length >= want.min, `only ${titles.length} kept`)
    if (want.top) assert.ok(titles.slice(0, 5).every((t) => t.toUpperCase().includes(want.top.toUpperCase())), titles.slice(0, 5).join("\n"))
    for (const g of want.gone ?? []) assert.ok(!titles.some((t) => t.includes(g)), `${g} came back`)
    if (!titles.length) assert.ok(r.notes.some((n) => n.startsWith("No good match")), r.notes.join("\n"))
  })
}

test("the search notes count Ruten and Shopee offers from BigGo", async () => {
  const r = await shopFor(SIX).search({ query: "EC11 旋鈕帽" })
  assert.ok(r.notes.includes("Ruten (露天): 6 offers, through BigGo."), r.notes.join("\n"))
  assert.ok(r.notes.includes("Shopee: 4 offers, through BigGo."), r.notes.join("\n"))
  assert.ok(r.notes.some((n) => /^Dropped 20 offers/.test(n)), r.notes.join("\n"))
})

test("words match standing alone, in other spellings", () => {
  assert.ok(hasWord("慢斷 5*20mm陶瓷保險絲管", "5x20"))
  assert.ok(hasWord("熔斷器 1A 3A 5A", "3a"))
  assert.ok(!hasWord("熔斷器 13A", "3a"))
  assert.ok(hasWord("XH2.54-4P線 雙頭", "4p"))
  assert.ok(hasWord("ＥＣ１１ 旋鈕", "ec11"))
  assert.ok(hasWord("M3*6 KM平頭", "m3"))
  assert.ok(!hasWord("M35 螺絲", "m3"))
  assert.ok(hasWord("TJC8048X550-011R 串口屏", "tjc8048x550_011r"))
  assert.ok(!hasWord("Kobo TJC - 洞裏乾坤", "tjc8048x550_011r"))
})

test("everyday queries keep their products", () => {
  const cases = [
    ["Nintendo Switch 2 主機", "Nintendo 任天堂 NS2 Switch2 瑪利歐賽車世界 同捆遊戲主機", true],
    ["Samsung 990 PRO 2TB", "SAMSUNG三星 990 PRO 2TB NVMe M.2 2280 PCIe 固態硬碟", true],
    ["MacBook Air M4 13吋", "【Apple】A+級福利品 MacBook Air 13吋 2025 M4晶片", true],
    ["小米 行動電源", "Xiaomi 小米 自帶線行動電源 10000 口袋版", true],
    ["小米 行動電源", "惠香 香Q豆絲250g夾鏈袋大包裝", false],
  ]
  for (const [q, title, keep] of cases) assert.equal(score(title, parseQuery(q)).keep, keep, `${q} / ${title}`)
})

test("a title's count of units: nested packs multiply, a bare multiplier counts 件", () => {
  const cases = [
    ["情人 超細柔抽取式衛生紙(100抽x10包/串)", { count: 10, unit: "包" }],
    ["BOXMAN 超輕柔抽取式衛生紙150抽12包X7串/箱", { count: 84, unit: "包" }],
    ["《百吉牌》《親柔》抽取式衛生紙100抽*64包/箱", { count: 64, unit: "包" }],
    ["韓國製10A大放電 18650充電鋰電池 3400mAh(2顆入)+充電器", { count: 2, unit: "顆" }],
    ["ARIEL 超濃縮抗菌抗臭洗衣精補充包1030gx6 (抗菌去漬型)", { count: 6, unit: "件" }],
    ["Oral-B 歐樂B iO電動牙刷刷頭8入組", { count: 8, unit: "入" }],
    ["Samsung 三星 990 PRO 2TB NVMe M.2 2280", null],
    ["M3*6 KM平頭 螺絲", null],
    ["一匙靈 洗衣精補充包1.5kg 1入", null],
  ]
  for (const [t, want] of cases) assert.deepEqual(unitCount(t), want, t)
})
