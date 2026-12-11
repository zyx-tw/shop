<!-- 翻译自 README.md(2026-12-11 版)。只翻 "For AI agents" 以上的章节，英文版更新时一起改。 -->

<div align="center">

<h1>shop</h1>

<p><strong>比较台湾各网购平台价格、盯降价的 MCP server。</strong></p>

[![CI](https://img.shields.io/github/actions/workflow/status/zyx-tw/shop/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/zyx-tw/shop/actions)
[![npm](https://img.shields.io/npm/v/@zyx-tw/shop?style=flat-square)](https://www.npmjs.com/package/@zyx-tw/shop)
[![Glama](https://img.shields.io/badge/Glama-MCP%20server-blue?style=flat-square)](https://glama.ai/mcp/servers/zyx-tw/shop)
[![License](https://img.shields.io/github/license/zyx-tw/shop?style=flat-square)](LICENSE)

[English](README.md) | [繁體中文](README.zh-TW.md) | **简体中文**

</div>

```text
> 找 Samsung 990 PRO 2TB，便宜的排前面。
search { "query": "Samsung 990 PRO 2TB", "sort": "price" }
  15,990  虾皮商城      三星 990 PRO 2TB 公司货          biggo:tw_mall_shopeemall-...
  16,149  PChome 24h    Samsung 三星 990 PRO 2TB NVMe    pchome:DRAH31-A900J9GWV
  16,814  momo购物网    【Samsung 三星】990 PRO 2TB      biggo:tw_pec_momoshop-14533840
  sources: pchome ok (20), biggo ok (30)
```

给想让 agent 在台湾帮忙购物的人。agent 一次搜索多家商店、读价格纪录，盯的商品降价时通知你。还是由你自己下单。它在你的电脑上运行，不用帐号，也不用 API key。

## 功能

- **一次搜索多家商店**：直接读 PChome 24h，再加上 BigGo，涵盖虾皮、露天、momo、Yahoo、Coupang 等。
- **依符合程度排序**：查找里的型号、尺寸与单位(5x20、3A、XH2.54、EC11)必须出现在标题。都不符合的商品会被去掉，所以空清单代表没有好的结果。
- **说明缺了什么**：每次回答都列出失败的来源，并说明 BigGo 有没有列出 momo、虾皮或露天。
- **有类型的结果**：每个工具都声明 `outputSchema` 并回传 `structuredContent`，文字也是同一份 JSON。每个工具说明都附范例。
- **读实时价格与库存**：PChome 商品直接从 PChome 读，含特价。
- **保留价格纪录**：每次搜索、查单品与检查盯价都会记一笔。
- **盯降价**：`watches` 工具检查到期的盯价，每次降价只通知一次。
- **数据都留在本机**：盯价与价格纪录存在你电脑上的 SQLite 档。

## 快速开始

需要 [Node.js](https://nodejs.org) 22.13 以上。

1. 把 server 加到你的 client：

   | Client | 安装 |
   |--------|------|
   | Claude Code | `claude mcp add --scope user --transport stdio shop -- npx -y @zyx-tw/shop` |
   | Codex | `codex mcp add shop -- npx -y @zyx-tw/shop` |
   | Cursor | [![Install in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=shop&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkB6eXgtdHcvc2hvcCJdfQ%3D%3D) |
   | VS Code | [![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_Server-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=shop&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40zyx-tw%2Fshop%22%5D%7D) |
   | Claude Desktop | 把下面的 JSON 加进 `claude_desktop_config.json`(Settings、Developer、Edit Config) |
   | Muse Code | 把下面的 Muse Code 区块加进 `~/.config/muse/settings.json` |

   ```json
   { "mcpServers": { "shop": { "command": "npx", "args": ["-y", "@zyx-tw/shop"] } } }
   ```

   Muse Code 读 `mcp_servers`，设置档还要有 `schema_version`。把这段合并进去：

   ```json
   {
     "schema_version": 1,
     "mcp_servers": {
       "shop": { "transport": "stdio", "command": "npx", "args": ["-y", "@zyx-tw/shop"], "mode": "optional" }
     }
   }
   ```

2. 开新的 session，问「找 Samsung 990 PRO 2TB，便宜的排前面。」。

### 云端 agent

有自己 VM 的云端 agent(例如 Meta Muse)可以在那里安装 server。粘贴这段 prompt：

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
> **只有 client 在跑时才会盯价。** 没有背景服务。`watches` 工具每个盯价最多每 6 小时查一次，所以在 session 开始时调用它。问 agent「盯的商品有降价吗？」。

## 使用方式

| 你问 | 它调用 |
|------|--------|
| 「找 25,000 以下的 PS5 Pro」 | `search { "query": "PS5 Pro", "max_price": 25000, "sort": "price" }` |
| 「这个有库存吗？」 | `item { "id": "pchome:DGBJGB-A900KOG6H" }` |
| 「上个月比较便宜吗？」 | `history { "id": "biggo:tw_mall_shopeemall-1.2", "days": 90 }` |
| 「低于 15,000 时告诉我」 | `watch { "id": "pchome:DRAH31-A900J9GWV", "below": 15000 }` |

## 工具

| 工具 | 作用 | 写入？ |
|------|------|--------|
| `search` | 所有来源的商品：id、商店、卖家、标题、价格、评分、网址，以及哪些来源有回应 | 读 |
| `item` | 一个 id 的目前价格。PChome 的 id 还有实时库存 | 读 |
| `history` | 这台电脑记录的价格点，含最低与最高 | 读 |
| `watch` | 为一个 id 设置目标价 | 写 |
| `watches` | 检查到期的盯价、列出全部，达到目标价的每个只通知一次 | 写 |
| `unwatch` | 停止盯价 | 删除 |

## 设置

| 参数 | 作用 | 预设 |
|------|------|------|
| `SHOP_DATA` | `shop.db` 所在的目录 | `~/.local/share/zyx-tw-shop`(Linux，或 `XDG_DATA_HOME` 底下)、`~/Library/Application Support/zyx-tw-shop`(macOS)、`%LOCALAPPDATA%\zyx-tw-shop`(Windows) |
| `SHOP_CHECK_HOURS` | 同一个盯价 2 次检查之间的小时数 | `6` |

要清掉所有数据，关掉 client 后删除这个目录。

## 运作方式

```mermaid
flowchart LR
  A[MCP client] -- stdio --> B[npx @zyx-tw/shop] --> C[PChome 24h]
  B --> D[BigGo]
  B --> E[(shop.db on your machine)]
```

每个主机一条队列：请求间隔 1.5 秒，每分钟最多 20 次，所以一次 10 个搜索会排队，不会失败。遇到 HTTP 403、429 或 5xx 时，该主机暂停 2 分钟，之后加倍，最多 1 小时。搜索结果缓存 10 分钟。它不保存任何机密，不登录商店，也不碰购物车。

## 限制

- **momo** 只有 BigGo 有列时才会出现。momo 的服务条款禁止直接自动访问。
- **虾皮** 只透过 BigGo 出现，一般虾皮卖家常常缺漏。
- **运费** 不知道。
- **价格纪录** 从你的电脑第一次看到商品时开始。BigGo 的历史端点会对其他 client 回传假纪录，所以不读。
- **盯价** 只在 MCP client 运行 server 时才会检查。

## 自架

同一份程序也能当成一个人的 HTTP 服务运行，用 timer 把每次降价推给 agent。https://shop.zyx.tw 就是这样为拥有者运行，不对其他人开放。

```sh
curl -fsSLO https://raw.githubusercontent.com/zyx-tw/shop/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/zyx-tw/shop/main/.env.example
sed -i "s/^SHOP_TOKEN=.*/SHOP_TOKEN=$(openssl rand -hex 32)/" .env
mkdir -p data && sudo chown 1000:1000 data
docker compose up -d
claude mcp add --scope user --transport http shop http://127.0.0.1:3170/mcp --header "Authorization: Bearer <SHOP_TOKEN>"
```

- `POST /api/check` 检查到期的盯价(`{"all": true}` 检查全部)，回传所有还没确认的通知。
- `POST /api/ack` 带 `{"ids": [...]}`，把通知标成已告知。
- `kilo/shop-check.py` 搭配 `kilo/shop-check.timer`，每 30 分钟为拥有者的 agent 做这 2 件事。
- 服务也会读 `SHOP_TOKEN`、`SHOP_VERSION`、`PORT`、`SHOP_BIND` 与 `SHOP_PORT`。

> [!IMPORTANT]
> port 绑在 127.0.0.1。开放给其他主机前，先在前面加 TLS。

## 其他

给 AI agent 的结构化信息与开发说明在[英文版](README.md#for-ai-agents)。

## 授权

[MIT](LICENSE)
