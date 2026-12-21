# AGENTS.md

Rules for changing this repository.

## Layout

- `bin/shop-mcp.mjs`: the npm package `@zyx-tw/shop`: the MCP server over stdio on a person's own machine.
- `app.mjs`: reads the environment and starts the hosted service.
- `lib/server.mjs`: HTTP: `/healthz`, `/mcp`, `/api/check`, `/api/ack`, all but `/healthz` behind `SHOP_TOKEN`.
- `lib/mcp.mjs`: the MCP tools and the instructions an agent reads. Its default wording is the npm package's. Every tool has a title, `readOnlyHint` and `destructiveHint`, and a strict input that refuses extra arguments.
- `lib/mcp-http.mjs`: one stateless `/mcp` for MCP 2026-07-28 (`server/discover`) and the 2025 `initialize` era.
- `lib/hosted.mjs`: the hosted service's wording (Kilo, Taobao through `web_search`). Not in the npm package.
- `lib/datadir.mjs`: where the npm package keeps `shop.db`.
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
8. The npm package works for anyone with no account. Nothing about Kilo, its owner or zyx.tw goes into a file listed in `files` of `package.json`: put it in `lib/hosted.mjs`, `lib/server.mjs`, `app.mjs` or `kilo/`. A test checks the package's instructions and tools.
9. In the npm package, stdout carries only MCP messages. Log to stderr.

## Release

Merging the Release Please pull request tags the version, publishes `@zyx-tw/shop` to npm through trusted publishing and `server.json` to the official MCP registry (`.github/workflows/release-please.yml`).

## Deploy

A merge to `main` ships the image through land to the Compose stack `shop` on VM 117 (`deploy/carrel-start.sh`, `compose.yaml`), behind https://shop.zyx.tw. The database is in the volume `/opt/shop/data`, so a deploy keeps it. The timer runs on kilo as a user unit: copy `kilo/shop-check.py` to `~/.local/share/shop/`, the 2 units to `~/.config/systemd/user/`, and write `~/.config/shop/env` (mode 600) with `SHOP_URL` and `SHOP_TOKEN`.
