// The service: reads its settings from the environment and listens.
import fs from "node:fs"
import path from "node:path"
import { openDb } from "./lib/db.mjs"
import { Polite } from "./lib/http.mjs"
import { HOSTED_TEXT } from "./lib/hosted.mjs"
import { createServer } from "./lib/server.mjs"
import { Shop } from "./lib/shop.mjs"

const data = process.env.SHOP_DATA || "./data"
fs.mkdirSync(data, { recursive: true })
const db = openDb(path.join(data, "shop.db"))
const shop = new Shop({ db, http: new Polite(), checkHours: Number(process.env.SHOP_CHECK_HOURS || 6), text: HOSTED_TEXT })
const version = process.env.SHOP_VERSION || "dev"
const port = Number(process.env.PORT || 8080)

createServer({ shop, token: process.env.SHOP_TOKEN || "", version }).listen(port, "0.0.0.0", () => {
  console.log(`shop ${version} listens on ${port}, MCP ${process.env.SHOP_TOKEN ? "on" : "off"}`)
})
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    db.close()
    process.exit(0)
  })
}
