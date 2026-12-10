#!/usr/bin/env bash
# The image as deployed: start it, then ask for health, the token gate, the tool list and the check API.
# ci runs it with the image loaded as ghcr.io/zyx-tw/shop:ci. No request leaves the container.
set -euo pipefail
name=shop-smoke
token=smoke-$RANDOM$RANDOM
trap 'docker logs $name; docker rm -f $name >/dev/null' EXIT
docker run -d --name $name -p 127.0.0.1:3997:8080 -e SHOP_TOKEN=$token ghcr.io/zyx-tw/shop:ci >/dev/null
base=http://127.0.0.1:3997
for i in $(seq 1 50); do curl -sf "$base/healthz" >/dev/null && break; sleep 0.2; done
code=$(curl -s -o /dev/null -w '%{http_code}' "$base/healthz")
echo "/healthz $code"
test "$code" = 200

rpc() {
  curl -s -X POST "$base$1" -H "content-type: application/json" -H "accept: application/json, text/event-stream" "${@:2}"
}
list='{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
code=$(rpc /mcp -o /dev/null -w '%{http_code}' -d "$list")
echo "/mcp without token $code"
test "$code" = 401
out=$(rpc /mcp -H "authorization: Bearer $token" -d "$list")
echo "/mcp tools/list ${out:0:120}"
for tool in search item history watch watches unwatch; do grep -qF "\"name\":\"$tool\"" <<<"$out"; done
out=$(rpc /api/check -H "authorization: Bearer $token" -d '{}')
echo "/api/check $out"
test "$out" = '{"checked":0,"errors":[],"notices":[]}'
# The database survives in /data.
docker exec $name test -s /data/shop.db
echo smoke ok
