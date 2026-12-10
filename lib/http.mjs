// A polite HTTP client: one queue per host, a few requests a minute, a short cache,
// and a pause after the host says no (HTTP 403, 429 or 5xx). A source that is pausing
// fails at once with the reason, so a caller can answer from the other source.

export const USER_AGENT = "shop-mcp/0.1 (+https://github.com/zyx-tw/shop)"

export class SourceError extends Error {
  /** wait: the client refused before asking the site (a pause or the per-minute cap). */
  constructor(source, message, { wait = false } = {}) {
    super(`${source}: ${message}`)
    this.source = source
    this.wait = wait
  }
}

export class Polite {
  /**
   * @param {object} o
   * @param {typeof fetch} [o.fetch]
   * @param {() => number} [o.now]
   * @param {(ms: number) => Promise<void>} [o.sleep]
   * @param {number} [o.perMinute] requests per host per minute
   * @param {number} [o.gapMs] the least time between 2 requests to one host
   * @param {number} [o.maxWaitMs] wait at most this long for a slot, then fail
   * @param {number} [o.timeoutMs]
   */
  constructor(o = {}) {
    this.fetch = o.fetch ?? globalThis.fetch
    this.now = o.now ?? Date.now
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.perMinute = o.perMinute ?? 20
    this.gapMs = o.gapMs ?? 1500
    this.maxWaitMs = o.maxWaitMs ?? 45_000
    this.timeoutMs = o.timeoutMs ?? 15_000
    this.hosts = new Map()
    this.cache = new Map()
  }

  host(name) {
    let h = this.hosts.get(name)
    if (!h) {
      h = { sent: [], tail: Promise.resolve(), pauseUntil: 0, pauseMs: 0, reason: "" }
      this.hosts.set(name, h)
    }
    return h
  }

  /** Why a host is pausing, or "" when it is not. */
  paused(name) {
    const h = this.host(name)
    if (this.now() >= h.pauseUntil) return ""
    return `paused until ${new Date(h.pauseUntil).toISOString()} after ${h.reason}`
  }

  /**
   * Send one request through the host's queue and return the parsed JSON.
   * @param {string} source the name in errors, e.g. "biggo"
   * @param {string} url
   * @param {RequestInit & {ttlMs?: number, fresh?: boolean}} [init]
   */
  async json(source, url, init = {}) {
    const { ttlMs = 0, fresh = false, ...req } = init
    const key = `${req.method ?? "GET"} ${url} ${req.body ?? ""}`
    const hit = this.cache.get(key)
    if (!fresh && hit && hit.until > this.now()) return hit.value
    const host = new URL(url).host
    const h = this.host(host)
    const run = h.tail.then(() => this.#send(source, host, url, req))
    h.tail = run.catch(() => {})
    const value = await run
    if (ttlMs > 0) this.cache.set(key, { until: this.now() + ttlMs, value })
    if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value)
    return value
  }

  async #send(source, host, url, req) {
    const h = this.host(host)
    const why = this.paused(host)
    if (why) throw new SourceError(source, why, { wait: true })
    // Wait for a slot: a gap after the last request, and at most perMinute in any minute.
    h.sent = h.sent.filter((t) => this.now() - t < 60_000)
    let wait = 0
    if (h.sent.length) wait = Math.max(wait, h.sent[h.sent.length - 1] + this.gapMs - this.now())
    if (h.sent.length >= this.perMinute) wait = Math.max(wait, h.sent[0] + 60_000 - this.now())
    if (wait > this.maxWaitMs) throw new SourceError(source, `too many requests this minute; try again in ${Math.ceil(wait / 1000)} s`, { wait: true })
    if (wait > 0) await this.sleep(wait)
    h.sent.push(this.now())

    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs)
    let res
    try {
      res = await this.fetch(url, {
        ...req,
        signal: ctl.signal,
        headers: { "user-agent": USER_AGENT, accept: "application/json", ...req.headers },
      })
    } catch (e) {
      throw new SourceError(source, ctl.signal.aborted ? `no answer in ${this.timeoutMs / 1000} s` : `network error (${e.message})`)
    } finally {
      clearTimeout(timer)
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      // Back off: 2 minutes, then double up to an hour, until a request succeeds.
      h.pauseMs = Math.min(h.pauseMs ? h.pauseMs * 2 : 120_000, 3_600_000)
      h.pauseUntil = this.now() + h.pauseMs
      h.reason = `HTTP ${res.status}`
      throw new SourceError(source, `HTTP ${res.status}; ${this.paused(host)}`)
    }
    if (!res.ok) throw new SourceError(source, `HTTP ${res.status}`)
    h.pauseMs = 0
    const text = await res.text()
    try {
      return JSON.parse(text)
    } catch {
      throw new SourceError(source, "the answer was not JSON; the site may have changed")
    }
  }
}
