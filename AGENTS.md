# AGENTS.md

Rules for changing this repository.

## Layout

- `app.mjs`: reads the environment and starts the service.
- `lib/server.mjs`: HTTP: `/healthz`, `/mcp`, `/api/check`, `/api/ack`, all but `/healthz` behind `SHOP_TOKEN`.
- `lib/mcp.mjs`: the MCP tools and the instructions an agent reads.
- `lib/shop.mjs`: what the tools do: search, item, history, watches and notices.
- `lib/sources.mjs`: the requests to PChome and BigGo, and their answers turned into one offer shape.
- `lib/http.mjs`: the polite client: per-host queue, rate cap, cache and pause after a refusal.
- `lib/db.mjs`: the SQLite schema.
- `kilo/`: the timer on the agent's host that asks for a check and hands each notice to the agent.

## Rules

1. Read a shop only where its robots.txt and terms allow automated access. momo's terms of service forbid it (section 8, item 4) and Taobao's robots.txt disallows every path: do not add a direct source for either.
2. Never log in to a shop, never send a cookie of a person's account, never touch a cart or checkout.
3. Every request goes through `Polite`. Do not raise its rate cap or remove the pause after 403, 429 or 5xx.
4. The answer names every source that failed. Never return an empty list when a source failed.
5. Do not read BigGo's price history endpoint. It answers clients other than its browser extension with made-up products, and the service does not pose as a browser.
6. Tests fake every source. No test sends a request off the machine.
7. A new tool gets a test, a row in the README Tools table and a line in the MCP instructions.

## Deploy

A merge to `main` ships the image through land to the Compose stack `shop` on VM 117 (`deploy/carrel-start.sh`, `compose.yaml`), behind https://shop.zyx.tw. The database is in the volume `/opt/shop/data`, so a deploy keeps it. The timer runs on kilo as a user unit: copy `kilo/shop-check.py` to `~/.local/share/shop/`, the 2 units to `~/.config/systemd/user/`, and write `~/.config/shop/env` (mode 600) with `SHOP_URL` and `SHOP_TOKEN`.
