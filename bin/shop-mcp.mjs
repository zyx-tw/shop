#!/usr/bin/env node
// The npm package: the MCP server over stdio on the person's own machine. No account, no token.
// stdout carries only the protocol; every log goes to stderr.
import fs from "node:fs"
import path from "node:path"
import { serveStdio } from "@modelcontextprotocol/server/stdio"
import { dataDir } from "../lib/datadir.mjs"
import { openDb } from "../lib/db.mjs"
import { Polite } from "../lib/http.mjs"
import { makeServer } from "../lib/mcp.mjs"
import { Shop } from "../lib/shop.mjs"

const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"))

if (process.argv.includes("--version")) {
  console.log(pkg.version)
  process.exit(0)
}
if (process.argv.includes("--help")) {
  console.log(`${pkg.name} ${pkg.version}: an MCP server over stdio. Add it to an MCP client; it is not run by hand.
Data: ${dataDir()} (set SHOP_DATA to move it). Docs: https://github.com/zyx-tw/shop`)
  process.exit(0)
}

const dir = dataDir()
fs.mkdirSync(dir, { recursive: true })
const db = openDb(path.join(dir, "shop.db"))
const shop = new Shop({ db, http: new Polite(), checkHours: Number(process.env.SHOP_CHECK_HOURS || 6) })
// serveStdio picks the protocol era from the first message: 2025 initialize or 2026-07-28 server/discover.
serveStdio(() => makeServer(shop, pkg.version))
console.error(`shop ${pkg.version} on stdio, data in ${dir}`)

const close = () => {
  db.close()
  process.exit(0)
}
process.stdin.on("end", close)
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, close)
