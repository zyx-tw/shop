// The HTTP side: /healthz, the MCP tools at /mcp, and /api/check and /api/ack for the
// timer that tells Kilo about price drops. Everything but /healthz needs the bearer token.
import crypto from "node:crypto"
import http from "node:http"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { HOSTED_MCP } from "./hosted.mjs"
import { makeServer } from "./mcp.mjs"

const digest = (v) => crypto.createHash("sha256").update(v).digest()
const send = (res, code, body) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body))

async function readJson(req, limit) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) return { error: 413 }
    chunks.push(c)
  }
  const raw = Buffer.concat(chunks).toString("utf8")
  if (!raw) return { body: {} }
  try {
    return { body: JSON.parse(raw) }
  } catch {
    return { error: 400 }
  }
}

/**
 * @param {object} o
 * @param {import("./shop.mjs").Shop} o.shop
 * @param {string} o.token
 * @param {string} [o.version]
 */
export function createServer({ shop, token, version = "dev" }) {
  const allowed = (req) => {
    const got = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1]
    return Boolean(token && got && crypto.timingSafeEqual(digest(got), digest(token)))
  }
  // The check runs one at a time: a second call waits for the first.
  let checking = Promise.resolve()

  return http.createServer(async (req, res) => {
    const path = new URL(req.url, "http://x").pathname
    try {
      if (path === "/healthz") return send(res, 200, { ok: true, version })
      if (!["/mcp", "/api/check", "/api/ack"].includes(path)) return send(res, 404, { error: "Not found. The MCP endpoint is /mcp." })
      if (!token) return send(res, 503, { error: "The service has no SHOP_TOKEN set." })
      if (!allowed(req)) return send(res, 401, { error: "Send Authorization: Bearer <token>." })
      if (req.method !== "POST") return send(res, 405, { error: "Use POST." })
      const { body, error } = await readJson(req, 1024 * 1024)
      if (error === 413) return send(res, 413, { error: "A request is 1 MiB at most." })
      if (error) return send(res, 400, { error: "The body must be JSON." })

      if (path === "/api/check") {
        const run = checking.then(() => shop.check({ all: body.all === true }))
        checking = run.catch(() => {})
        return send(res, 200, await run)
      }
      if (path === "/api/ack") {
        const ids = Array.isArray(body.ids) ? body.ids.filter((n) => Number.isInteger(n)) : []
        return send(res, 200, shop.ack(ids))
      }
      // Each MCP request gets its own server and transport: no session lives between calls.
      const server = makeServer(shop, version, HOSTED_MCP)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on("close", () => {
        transport.close()
        server.close()
      })
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch (e) {
      console.error(e)
      if (!res.headersSent) send(res, 500, { error: "The request failed on the server; see its log." })
    }
  })
}
