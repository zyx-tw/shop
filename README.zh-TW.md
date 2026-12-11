<!-- 翻譯自 README.md(2026-12-11 版)。只翻 "For AI agents" 以上的章節，英文版更新時一起改。 -->

<div align="center">

<h1>shop</h1>

<p><strong>比較台灣各網購平台價格、盯降價的 MCP server。</strong></p>

[![CI](https://img.shields.io/github/actions/workflow/status/zyx-tw/shop/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/zyx-tw/shop/actions)
[![npm](https://img.shields.io/npm/v/@zyx-tw/shop?style=flat-square)](https://www.npmjs.com/package/@zyx-tw/shop)
[![Glama](https://img.shields.io/badge/Glama-MCP%20server-blue?style=flat-square)](https://glama.ai/mcp/servers/zyx-tw/shop)
[![License](https://img.shields.io/github/license/zyx-tw/shop?style=flat-square)](LICENSE)

[English](README.md) | **繁體中文** | [简体中文](README.zh-CN.md)

</div>

```text
> 找 Samsung 990 PRO 2TB，便宜的排前面。
search { "query": "Samsung 990 PRO 2TB", "sort": "price" }
  15,990  蝦皮商城      三星 990 PRO 2TB 公司貨          biggo:tw_mall_shopeemall-...
  16,149  PChome 24h    Samsung 三星 990 PRO 2TB NVMe    pchome:DRAH31-A900J9GWV
  16,814  momo購物網    【Samsung 三星】990 PRO 2TB      biggo:tw_pec_momoshop-14533840
  sources: pchome ok (20), biggo ok (30)
```

給想讓 agent 在台灣幫忙購物的人。agent 一次搜尋多家商店、讀價格紀錄，盯的商品降價時通知你。還是由你自己下單。它在你的電腦上執行，不用帳號，也不用 API key。

## 功能

- **一次搜尋多家商店**：直接讀 PChome 24h，再加上 BigGo，涵蓋蝦皮、露天、momo、Yahoo、Coupang 等。
- **依符合程度排序**：查詢裡的型號、尺寸與單位(5x20、3A、XH2.54、EC11)必須出現在標題。都不符合的商品會被去掉，所以空清單代表沒有好的結果。
- **說明缺了什麼**：每次回答都列出失敗的來源，並說明 BigGo 有沒有列出 momo、蝦皮或露天。
- **有型別的結果**：每個工具都宣告 `outputSchema` 並回傳 `structuredContent`，文字也是同一份 JSON。每個工具說明都附範例。
- **讀即時價格與庫存**：PChome 商品直接從 PChome 讀，含特價。
- **保留價格紀錄**：每次搜尋、查單品與檢查盯價都會記一筆。
- **盯降價**：`watches` 工具檢查到期的盯價，每次降價只通知一次。
- **資料都留在本機**：盯價與價格紀錄存在你電腦上的 SQLite 檔。

## 快速開始

需要 [Node.js](https://nodejs.org) 22.13 以上。

1. 把 server 加到你的 client：

   | Client | 安裝 |
   |--------|------|
   | Claude Code | `claude mcp add --scope user --transport stdio shop -- npx -y @zyx-tw/shop` |
   | Codex | `codex mcp add shop -- npx -y @zyx-tw/shop` |
   | Cursor | [![Install in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=shop&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkB6eXgtdHcvc2hvcCJdfQ%3D%3D) |
   | VS Code | [![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_Server-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=shop&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40zyx-tw%2Fshop%22%5D%7D) |
   | Claude Desktop | 把下面的 JSON 加進 `claude_desktop_config.json`(Settings、Developer、Edit Config) |
   | Muse Code | 把下面的 Muse Code 區塊加進 `~/.config/muse/settings.json` |

   ```json
   { "mcpServers": { "shop": { "command": "npx", "args": ["-y", "@zyx-tw/shop"] } } }
   ```

   Muse Code 讀 `mcp_servers`，設定檔還要有 `schema_version`。把這段合併進去：

   ```json
   {
     "schema_version": 1,
     "mcp_servers": {
       "shop": { "transport": "stdio", "command": "npx", "args": ["-y", "@zyx-tw/shop"], "mode": "optional" }
     }
   }
   ```

2. 開新的 session，問「找 Samsung 990 PRO 2TB，便宜的排前面。」。

### 雲端 agent

有自己 VM 的雲端 agent(例如 Meta Muse)可以在那裡安裝 server。貼上這段 prompt：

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
> **只有 client 在跑時才會盯價。** 沒有背景服務。`watches` 工具每個盯價最多每 6 小時查一次，所以在 session 開始時呼叫它。問 agent「盯的商品有降價嗎？」。

## 使用方式

| 你問 | 它呼叫 |
|------|--------|
| 「找 25,000 以下的 PS5 Pro」 | `search { "query": "PS5 Pro", "max_price": 25000, "sort": "price" }` |
| 「這個有庫存嗎？」 | `item { "id": "pchome:DGBJGB-A900KOG6H" }` |
| 「上個月比較便宜嗎？」 | `history { "id": "biggo:tw_mall_shopeemall-1.2", "days": 90 }` |
| 「低於 15,000 時告訴我」 | `watch { "id": "pchome:DRAH31-A900J9GWV", "below": 15000 }` |

## 工具

| 工具 | 作用 | 寫入？ |
|------|------|--------|
| `search` | 所有來源的商品：id、商店、賣家、標題、價格、評分、網址，以及哪些來源有回應 | 讀 |
| `item` | 一個 id 的目前價格。PChome 的 id 還有即時庫存 | 讀 |
| `history` | 這台電腦記錄的價格點，含最低與最高 | 讀 |
| `watch` | 為一個 id 設定目標價 | 寫 |
| `watches` | 檢查到期的盯價、列出全部，達到目標價的每個只通知一次 | 寫 |
| `unwatch` | 停止盯價 | 刪除 |

## 設定

| 參數 | 作用 | 預設 |
|------|------|------|
| `SHOP_DATA` | `shop.db` 所在的目錄 | `~/.local/share/zyx-tw-shop`(Linux，或 `XDG_DATA_HOME` 底下)、`~/Library/Application Support/zyx-tw-shop`(macOS)、`%LOCALAPPDATA%\zyx-tw-shop`(Windows) |
| `SHOP_CHECK_HOURS` | 同一個盯價 2 次檢查之間的小時數 | `6` |

要清掉所有資料，關掉 client 後刪除這個目錄。

## 運作方式

```mermaid
flowchart LR
  A[MCP client] -- stdio --> B[npx @zyx-tw/shop] --> C[PChome 24h]
  B --> D[BigGo]
  B --> E[(shop.db on your machine)]
```

每個主機一條佇列：請求間隔 1.5 秒，每分鐘最多 20 次，所以一次 10 個搜尋會排隊，不會失敗。遇到 HTTP 403、429 或 5xx 時，該主機暫停 2 分鐘，之後加倍，最多 1 小時。搜尋結果快取 10 分鐘。它不保存任何機密，不登入商店，也不碰購物車。

## 限制

- **momo** 只有 BigGo 有列時才會出現。momo 的服務條款禁止直接自動存取。
- **蝦皮** 只透過 BigGo 出現，一般蝦皮賣家常常缺漏。
- **運費** 不知道。
- **價格紀錄** 從你的電腦第一次看到商品時開始。BigGo 的歷史端點會對其他 client 回傳假紀錄，所以不讀。
- **盯價** 只在 MCP client 執行 server 時才會檢查。

## 自架

同一份程式也能當成一個人的 HTTP 服務執行，用 timer 把每次降價推給 agent。https://shop.zyx.tw 就是這樣為擁有者執行，不對其他人開放。

```sh
curl -fsSLO https://raw.githubusercontent.com/zyx-tw/shop/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/zyx-tw/shop/main/.env.example
sed -i "s/^SHOP_TOKEN=.*/SHOP_TOKEN=$(openssl rand -hex 32)/" .env
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d
claude mcp add --scope user --transport http shop http://127.0.0.1:3170/mcp --header "Authorization: Bearer <SHOP_TOKEN>"
```

- `POST /api/check` 檢查到期的盯價(`{"all": true}` 檢查全部)，回傳所有還沒確認的通知。
- `POST /api/ack` 帶 `{"ids": [...]}`，把通知標成已告知。
- `kilo/shop-check.py` 搭配 `kilo/shop-check.timer`，每 30 分鐘為擁有者的 agent 做這 2 件事。
- 服務也會讀 `SHOP_TOKEN`、`SHOP_VERSION`、`PORT`、`SHOP_BIND` 與 `SHOP_PORT`。

> [!IMPORTANT]
> port 綁在 127.0.0.1。開放給其他主機前，先在前面加 TLS。

## 其他

給 AI agent 的結構化資訊與開發說明在[英文版](README.md#for-ai-agents)。

## 授權

[MIT](LICENSE)
