<div align="center">

<h1>shop</h1>

<p><strong>An MCP server that compares prices across Taiwan online shops and watches for drops.</strong></p>

[![CI](https://img.shields.io/github/actions/workflow/status/zyx-tw/shop/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/zyx-tw/shop/actions)
[![Image](https://img.shields.io/badge/ghcr.io-zyx--tw%2Fshop-111111?style=flat-square&logo=docker&logoColor=white)](https://github.com/zyx-tw/shop/pkgs/container/shop)
[![MCP](https://img.shields.io/badge/MCP-server-000000?style=flat-square)](https://modelcontextprotocol.io)
[![License](https://img.shields.io/github/license/zyx-tw/shop?style=flat-square)](LICENSE)

</div>

```text
> Find a Samsung 990 PRO 2TB, cheapest first.
search { "query": "Samsung 990 PRO 2TB", "sort": "price" }
  15,990  蝦皮商城      三星 990 PRO 2TB 公司貨          biggo:tw_mall_shopeemall-...
  16,149  PChome 24h    Samsung 三星 990 PRO 2TB NVMe    pchome:DRAH31-A900J9GWV
  16,814  momo購物網    【Samsung 三星】990 PRO 2TB      biggo:tw_pec_momoshop-14533840
  sources: pchome ok (20), biggo ok (30)
```

For a person who lets an agent shop for them. The agent searches many shops in one call, reads the price history and hears when a watched price drops. The person still buys by hand.

## Features

- **Search many shops at once**: PChome 24h directly, plus BigGo, which covers Shopee, Ruten, momo, Yahoo, Coupang and more.
- **Rank by fit**: model numbers, sizes and units in the query (5x20, 3A, XH2.54, EC11) must appear in a title. Offers that match none are dropped, so an empty list means no good match.
- **Say what is missing**: every answer names the sources that failed and says whether BigGo listed momo, Shopee or Ruten.
- **Typed results**: every tool declares an `outputSchema` and returns `structuredContent`, with the same JSON as text. Each tool description has an example.
- **Read live price and stock**: PChome items come straight from PChome, with the sale price.
- **Keep price history**: every search, item call and watch check records a point.
- **Watch for a drop**: a timer asks the service to check, and each drop goes to the agent once.

## Quick start

```sh
curl -fsSLO https://raw.githubusercontent.com/zyx-tw/shop/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/zyx-tw/shop/main/.env.example
sed -i "s/^SHOP_TOKEN=.*/SHOP_TOKEN=$(openssl rand -hex 32)/" .env
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d
```

`ghcr.io/zyx-tw/shop` listens on 127.0.0.1:3170. Add it to Claude Code:

```sh
claude mcp add --scope user --transport http shop http://127.0.0.1:3170/mcp --header "Authorization: Bearer <SHOP_TOKEN>"
```

> [!IMPORTANT]
> The port binds to 127.0.0.1. Put TLS in front before you open it to another host.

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
| `history` | The points the service recorded, with the low and high | read |
| `watch` | Tell the agent when the price is at or under a target | write |
| `watches` | The watches with their last price and check | read |
| `unwatch` | Stop a watch | destroy |

The timer side is HTTP, with the same token:

- `POST /api/check` checks the watches that are due (`{"all": true}` checks all) and returns every notice not yet acknowledged.
- `POST /api/ack` with `{"ids": [...]}` marks notices as told.

`kilo/shop-check.py` with `kilo/shop-check.timer` does both every 30 minutes and hands each notice to the agent's home conversation through a Unix socket.

## Configuration

| Key | Sets | Default |
|-----|------|---------|
| `SHOP_TOKEN` | The bearer token for `/mcp` and `/api` | required |
| `SHOP_CHECK_HOURS` | Hours between 2 checks of one watch | `6` |
| `SHOP_DATA` | The directory of `shop.db` | `/data` in the image |
| `SHOP_VERSION` | The image tag, shown by `/healthz` | `main` |
| `SHOP_BIND`, `SHOP_PORT` | Where compose publishes the port | `127.0.0.1`, `3170` |

## How it works

```mermaid
flowchart LR
  A[agent] -- MCP --> B[shop] --> C[PChome 24h]
  B --> D[BigGo]
  E[timer] -- /api/check --> B
  E -- notice --> A
```

Each host gets 1 queue: requests go 1.5 s apart, at most 20 a minute, so a batch of 10 searches waits instead of failing. After HTTP 403, 429 or 5xx the host pauses for 2 minutes, doubling up to an hour. The service caches a search for 10 minutes. It holds only its token. It never logs in to a shop and never touches a cart.

## For AI agents

Facts for coding agents and LLM tools. The rules for changing the code are in [AGENTS.md](AGENTS.md).

- **Summary**: An MCP server that searches PChome 24h and BigGo, keeps price history and watches prices for one person.
- **Type**: mcp
- **Interfaces**: MCP `shop` at `/mcp` (streamable HTTP, bearer token), HTTP `/api/check`, `/api/ack`, `/healthz`
- **Install**: `docker compose up -d`
- **Run**: `SHOP_TOKEN=dev node app.mjs`
- **Verify**: `curl -s http://127.0.0.1:8080/healthz` prints `"ok":true`
- **Config**: `SHOP_TOKEN`, `SHOP_CHECK_HOURS`, `SHOP_DATA`, `SHOP_VERSION`, `PORT`
- **Secrets**: `SHOP_TOKEN`, in the stack's `.env` and on the agent's side in its MCP config
- **Limits**: momo appears only when BigGo lists it, because momo's terms forbid direct automated access. Shopee appears only through BigGo, and ordinary Shopee sellers are often missing. Taobao, Tmall and 1688 are searched by the zyx utils tool `web_search` (scope `taobao` or `shop`), not by this server, because they need a real browser. Shipping cost is unknown. History starts when the service first sees an item, because BigGo's history endpoint answers other clients with made-up records.

## Development

```sh
git clone https://github.com/zyx-tw/shop && cd shop
npm install
npm test
```

CI runs the tests with every source faked, builds the image and smoke-tests it.

## License

[MIT](LICENSE)
