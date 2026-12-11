<div align="center">

<h1>shop</h1>

<p><strong>An MCP server that compares prices across Taiwan online shops and watches for drops.</strong></p>

[![CI](https://img.shields.io/github/actions/workflow/status/zyx-tw/shop/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/zyx-tw/shop/actions)
[![npm](https://img.shields.io/npm/v/@zyx-tw/shop?style=flat-square)](https://www.npmjs.com/package/@zyx-tw/shop)
[![Glama](https://img.shields.io/badge/Glama-MCP%20server-blue?style=flat-square)](https://glama.ai/mcp/servers/zyx-tw/shop)
[![License](https://img.shields.io/github/license/zyx-tw/shop?style=flat-square)](LICENSE)

**English** | [繁體中文](README.zh-TW.md) | [简体中文](README.zh-CN.md)

</div>

```text
> Find a Samsung 990 PRO 2TB, cheapest first.
search { "query": "Samsung 990 PRO 2TB", "sort": "price" }
  15,990  蝦皮商城      三星 990 PRO 2TB 公司貨          biggo:tw_mall_shopeemall-...
  16,149  PChome 24h    Samsung 三星 990 PRO 2TB NVMe    pchome:DRAH31-A900J9GWV
  16,814  momo購物網    【Samsung 三星】990 PRO 2TB      biggo:tw_pec_momoshop-14533840
  sources: pchome ok (20), biggo ok (30)
```

For anyone who lets an agent shop in Taiwan. The agent searches many shops in one call, reads the price history and tells you when a watched price drops. You still buy by hand. It runs on your machine with no account and no API key.

## Features

- **Search many shops at once**: PChome 24h directly, plus BigGo, which covers Shopee, Ruten, momo, Yahoo, Coupang and more.
- **Rank by fit**: model numbers, sizes and units in the query (5x20, 3A, XH2.54, EC11) must appear in a title. Offers that match none are dropped, so an empty list means no good match.
- **Say what is missing**: every answer names the sources that failed and says whether BigGo listed momo, Shopee or Ruten.
- **Typed results**: every tool declares an `outputSchema` and returns `structuredContent`, with the same JSON as text. Each tool description has an example.
- **Read live price and stock**: PChome items come straight from PChome, with the sale price.
- **Keep price history**: every search, item call and watch check records a point.
- **Watch for a drop**: the `watches` tool checks the watches that are due and reports each drop once.
- **Keep everything local**: watches and history live in a SQLite file on your machine.

## Quick start

You need [Node.js](https://nodejs.org) 22.13 or later.

1. Add the server to your client:

   | Client | Install |
   |--------|---------|
   | Claude Code | `claude mcp add --scope user --transport stdio shop -- npx -y @zyx-tw/shop` |
   | Codex | `codex mcp add shop -- npx -y @zyx-tw/shop` |
   | Cursor | [![Install in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=shop&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkB6eXgtdHcvc2hvcCJdfQ%3D%3D) |
   | VS Code | [![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_Server-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=shop&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40zyx-tw%2Fshop%22%5D%7D) |
   | Claude Desktop | add the JSON below to `claude_desktop_config.json` (Settings, Developer, Edit Config) |
   | Muse Code | add the Muse Code block below to `~/.config/muse/settings.json` |

   ```json
   { "mcpServers": { "shop": { "command": "npx", "args": ["-y", "@zyx-tw/shop"] } } }
   ```

   Muse Code reads `mcp_servers`, and its settings file needs `schema_version`. Merge this into the file:

   ```json
   {
     "schema_version": 1,
     "mcp_servers": {
       "shop": { "transport": "stdio", "command": "npx", "args": ["-y", "@zyx-tw/shop"], "mode": "optional" }
     }
   }
   ```

2. Start a new session and ask "Find a Samsung 990 PRO 2TB, cheapest first.".

### Cloud agents

A cloud agent with its own VM, such as Meta Muse, can install the server there. Paste this prompt:

```text
Install the MCP server @zyx-tw/shop on your own machine and use it for me.
1. Make sure Node.js 22.13 or later is installed: run `node --version`, and install Node.js 22 or 24 if it is missing or older.
2. Run `npx -y @zyx-tw/shop --version` to check that the package installs.
3. Add it as a stdio MCP server: command `npx`, args `["-y", "@zyx-tw/shop"]`. It needs no account, key or token.
4. List its tools. You should see search, item, history, watch, watches and unwatch.
5. Call search with {"query": "Samsung 990 PRO 2TB", "sort": "price"} and show me the 3 cheapest offers with their urls.
It only reads public prices. It never logs in, buys or touches a cart.
```

> [!NOTE]
> **Watches run only while your client runs.** There is no background service. The `watches` tool checks each watch at most every 6 hours, so call it when a session starts. Ask your agent "Did any watched price drop?".

## Usage

| You ask | It calls |
|---------|----------|
| "Find a PS5 Pro under 25,000" | `search { "query": "PS5 Pro", "max_price": 25000, "sort": "price" }` |
| "Is this one in stock?" | `item { "id": "pchome:DGBJGB-A900KOG6H" }` |
| "Was it cheaper last month?" | `history { "id": "biggo:tw_mall_shopeemall-1.2", "days": 90 }` |
| "Tell me when it is under 15,000" | `watch { "id": "pchome:DRAH31-A900J9GWV", "below": 15000 }` |

## Tools

| Tool | Does | Writes? |
|------|------|---------|
| `search` | Offers from every source: id, shop, seller, title, price, rating, url, and which sources answered | read |
| `item` | The current price of one id. A PChome id also has live stock | read |
| `history` | The points recorded on this machine, with the low and high | read |
| `watch` | Keep a target price for an id | write |
| `watches` | Check the watches that are due, list them, and report each one that reached its target, once | write |
| `unwatch` | Stop a watch | destroy |

## Configuration

| Key | Sets | Default |
|-----|------|---------|
| `SHOP_DATA` | The directory of `shop.db` | `~/.local/share/zyx-tw-shop` (Linux, or under `XDG_DATA_HOME`), `~/Library/Application Support/zyx-tw-shop` (macOS), `%LOCALAPPDATA%\zyx-tw-shop` (Windows) |
| `SHOP_CHECK_HOURS` | Hours between 2 checks of one watch | `6` |

To forget everything, close the client and delete that directory.

## How it works

```mermaid
flowchart LR
  A[MCP client] -- stdio --> B[npx @zyx-tw/shop] --> C[PChome 24h]
  B --> D[BigGo]
  B --> E[(shop.db on your machine)]
```

Each host gets 1 queue: requests go 1.5 s apart, at most 20 a minute, so a batch of 10 searches waits instead of failing. After HTTP 403, 429 or 5xx the host pauses for 2 minutes, doubling up to an hour. Searches stay in a 10 minute cache. It holds no secret. It never logs in to a shop and never touches a cart.

## Limits

- **momo** appears only when BigGo lists it. momo's terms of service forbid direct automated access.
- **Shopee** appears only through BigGo, and ordinary Shopee sellers are often missing.
- **Shipping** cost is unknown.
- **History** starts when your machine first sees an item. BigGo's history endpoint answers other clients with made-up records, so it is not read.
- **Watches** are checked only while an MCP client runs the server.

## Self-hosting

The same code runs as one person's HTTP service with a timer that pushes each drop to an agent. This is how https://shop.zyx.tw runs for its owner; it is not open to others.

```sh
curl -fsSLO https://raw.githubusercontent.com/zyx-tw/shop/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/zyx-tw/shop/main/.env.example
sed -i "s/^SHOP_TOKEN=.*/SHOP_TOKEN=$(openssl rand -hex 32)/" .env
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d
claude mcp add --scope user --transport http shop http://127.0.0.1:3170/mcp --header "Authorization: Bearer <SHOP_TOKEN>"
```

- `POST /api/check` checks the watches that are due (`{"all": true}` checks all) and returns every notice not yet acknowledged.
- `POST /api/ack` with `{"ids": [...]}` marks notices as told.
- `kilo/shop-check.py` with `kilo/shop-check.timer` does both every 30 minutes for the owner's agent.
- The service also reads `SHOP_TOKEN`, `SHOP_VERSION`, `PORT`, `SHOP_BIND` and `SHOP_PORT`.

> [!IMPORTANT]
> The port binds to 127.0.0.1. Put TLS in front before you open it to another host.

## For AI agents

Facts for coding agents and LLM tools. The rules for changing the code are in [AGENTS.md](AGENTS.md).

- **Summary**: MCP server that searches PChome 24h and BigGo, keeps price history and watches prices, on the user's own machine.
- **Type**: mcp
- **Interfaces**: MCP `shop` (stdio, `npx -y @zyx-tw/shop`); self-hosted: MCP at `/mcp` (streamable HTTP, bearer token)
- **Install**: `claude mcp add --scope user --transport stdio shop -- npx -y @zyx-tw/shop`
- **Run**: the host starts the MCP server; nothing to run by hand
- **Verify**: call `search` with `{"query": "AA 電池"}` and check `sources.pchome.ok`
- **Config**: `SHOP_DATA`, `SHOP_CHECK_HOURS`
- **Secrets**: none
- **Limits**: momo and Shopee only through BigGo; watches are checked only while the client runs; never buys or logs in

## Development

```sh
git clone https://github.com/zyx-tw/shop && cd shop
npm install
npm test
```

CI runs the tests on Node 22 and 24 with every source faked, builds the image and smoke-tests it. Merging the Release Please pull request publishes to npm and the MCP registry.

## License

[MIT](LICENSE)
