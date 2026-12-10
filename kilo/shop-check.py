#!/usr/bin/env python3
"""Ask shop to check the watches that are due, tell Kilo home about each notice, then acknowledge it.

Run on kilo by shop-check.timer. Settings come from the environment:
  SHOP_URL     the service, e.g. https://shop.zyx.tw
  SHOP_TOKEN   its bearer token
  SHOP_NOTIFY_SOCKET  kilod's socket (default /run/kilo/kilo.sock); tests point it at a fake

A notice that home did not take stays unacknowledged, so the next run sends it again.
Exits 0 when every notice went out, 1 otherwise.
"""
import json
import os
import socket
import sys
import urllib.request


def post(path, body):
    req = urllib.request.Request(
        os.environ["SHOP_URL"].rstrip("/") + path,
        data=json.dumps(body).encode(),
        headers={"authorization": "Bearer " + os.environ["SHOP_TOKEN"], "content-type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.load(r)


def words(n):
    if n["kind"] == "failing":
        return f"shop 降價監看連續 3 次查不到價格：{n['title']}。原因：{n['detail']}。{n['url']}"
    why = f"({n['detail']})" if n["detail"] else ""
    return f"shop 降價通知{why}：{n['title']} 現在 NT${n['price']:,}，目標 NT${n['below']:,}。{n['url']}"


def tell_home(text):
    s = socket.socket(socket.AF_UNIX)
    s.settimeout(30)
    s.connect(os.environ.get("SHOP_NOTIFY_SOCKET", "/run/kilo/kilo.sock"))
    s.sendall(json.dumps({"notify_home": text, "from": "shop"}).encode() + b"\n")
    answer = s.recv(4096)
    s.close()
    try:
        return json.loads(answer or b"{}").get("ok", False)
    except ValueError:
        return False


def main():
    result = post("/api/check", {"all": "--all" in sys.argv})
    sent = []
    for n in result["notices"]:
        try:
            if tell_home(words(n)):
                sent.append(n["id"])
        except OSError as e:
            print(f"shop-check: kilod did not take notice {n['id']} ({e})", file=sys.stderr)
    if sent:
        post("/api/ack", {"ids": sent})
    print(json.dumps({"checked": result["checked"], "errors": result["errors"], "sent": len(sent), "held": len(result["notices"]) - len(sent)}))
    return 0 if len(sent) == len(result["notices"]) else 1


if __name__ == "__main__":
    sys.exit(main())
