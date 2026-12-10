// kilo/shop-check.py against a fake service and a fake kilod socket.
import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "kilo", "shop-check.py")
const NOTICES = [
  { id: 7, kind: "drop", item_id: "pchome:A", title: "SSD", price: 2990, below: 3000, url: "https://24h.pchome.com.tw/prod/A", detail: "for the NAS", at: "x" },
  { id: 8, kind: "failing", item_id: "biggo:B", title: "Switch", price: null, below: 9000, url: "", detail: "HTTP 403", at: "x" },
]

async function run(kilodOk) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shop-check-"))
  const sock = path.join(dir, "kilo.sock")
  const heard = []
  const kilod = net.createServer((c) => {
    c.on("data", (d) => {
      heard.push(JSON.parse(d.toString()))
      c.end(JSON.stringify({ ok: kilodOk }) + "\n")
    })
  })
  await new Promise((r) => kilod.listen(sock, r))
  const calls = []
  const api = http.createServer((req, res) => {
    let body = ""
    req.on("data", (c) => (body += c))
    req.on("end", () => {
      calls.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body) })
      res.setHeader("content-type", "application/json")
      res.end(JSON.stringify(req.url === "/api/check" ? { checked: 2, errors: [], notices: NOTICES } : { acked: 2 }))
    })
  })
  await new Promise((r) => api.listen(0, "127.0.0.1", r))
  // The script blocks on its requests, so it runs async while the fakes answer.
  const child = await new Promise((resolve) => {
    const p = spawn("python3", ["-I", script], {
      env: { ...process.env, SHOP_URL: `http://127.0.0.1:${api.address().port}`, SHOP_TOKEN: "tk", SHOP_NOTIFY_SOCKET: sock },
    })
    let out = ""
    p.stdout.on("data", (d) => (out += d))
    p.on("close", (code) => resolve({ code, out }))
  })
  api.close()
  kilod.close()
  fs.rmSync(dir, { recursive: true, force: true })
  return { ...child, heard, calls }
}

test("every notice goes to home and is acknowledged", async () => {
  const r = await run(true)
  assert.equal(r.code, 0)
  assert.equal(r.heard.length, 2)
  assert.equal(r.heard[0].from, "shop")
  assert.match(r.heard[0].notify_home, /降價通知\(for the NAS\)：SSD 現在 NT\$2,990，目標 NT\$3,000/)
  assert.match(r.heard[1].notify_home, /連續 3 次查不到價格：Switch。原因：HTTP 403/)
  assert.equal(r.calls[0].auth, "Bearer tk")
  assert.deepEqual(r.calls.at(-1), { path: "/api/ack", auth: "Bearer tk", body: { ids: [7, 8] } })
})

test("a notice home did not take stays unacknowledged", async () => {
  const r = await run(false)
  assert.equal(r.code, 1)
  assert.equal(r.calls.length, 1, "no ack is sent")
  assert.equal(JSON.parse(r.out).held, 2)
})

test("the script compiles", () => {
  assert.equal(spawnSync("python3", ["-m", "py_compile", script]).status, 0)
})
