#!/usr/bin/env python3
# (c) 2026 0xgle. All rights reserved.
"""Off-line check of the collector against a pretend Blizzard API: two readings
of two houses, history, order books, names, the Mint data file."""
import email.utils, http.server, json, os, sys, tempfile, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import collect as c

fails = 0
def ok(cond, name):
    global fails
    if not cond:
        fails += 1
        print("FAIL:", name)

STATE = {"round": 1, "mod": None}
def house_doc(hid):
    r = STATE["round"]
    if hid == 112:
        return {"id": 112}  # a hardcore house: no auctions field
    a = [{"id": 1, "item": {"id": 7001}, "buyout": 5000 + r * 100, "quantity": 1},
         {"id": 2, "item": {"id": 7001}, "buyout": 4500, "quantity": 1},
         {"id": 3, "item": {"id": 7002}, "bid": 50, "quantity": 1},
         {"id": 4, "item": {"id": 2770}, "buyout": 600, "quantity": 20}]
    return {"auctions": a}
COMM = {"auctions": [{"id": 10, "item": {"id": 2770}, "quantity": 100, "unit_price": 30},
                     {"id": 11, "item": {"id": 2770}, "quantity": 50, "unit_price": 28},
                     {"id": 12, "item": {"id": 2840}, "quantity": 10, "unit_price": 100}]}
ITEMS = {7001: {"name": {"en_US": "Bronze Sword", "de_DE": "Bronzeschwert", "es_ES": "Espada de bronce"},
                "quality": {"type": "UNCOMMON"}, "item_class": {"id": 2}, "sell_price": 900, "media": {"id": 7001}},
         2770: {"name": {"en_US": "Copper Ore", "de_DE": "Kupfererz"}, "quality": {"type": "COMMON"}, "item_class": {"id": 7}, "sell_price": 5}}

class Api(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, doc=None, head=()):
        body = json.dumps(doc).encode() if doc is not None else b""
        self.send_response(code)
        for k, v in head: self.send_header(k, v)
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_POST(self): self.send(200, {"access_token": "T", "expires_in": 3600})
    def do_GET(self):
        path, _, q = self.path.partition("?")
        if path == "/data/wow/ruleset/1/auctions/":
            return self.send(200, {"auctions": [{"id": 110, "name": "Alliance PvP"}, {"id": 112, "name": {"en_US": "Alliance Hardcore"}}]})
        if path in ("/data/wow/ruleset/1/auctions/110", "/data/wow/ruleset/1/auctions/112"):
            hid = int(path.rsplit("/", 1)[1])
            if hid == 110 and self.headers.get("If-Modified-Since") == STATE["mod"]:
                return self.send(304)
            return self.send(200, house_doc(hid), [("Last-Modified", STATE["mod"])])
        if path.endswith("/commodities"):
            return self.send(200, COMM)
        if path.startswith("/data/wow/item/"):
            iid = int(path.rsplit("/", 1)[1])
            return self.send(200, ITEMS[iid]) if iid in ITEMS else self.send(404)
        if path.startswith("/data/wow/media/item/"):
            return self.send(200, {"assets": [{"key": "icon", "value": "https://render/icons/56/inv_sword_04.jpg"}]})
        self.send(404)

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Api)
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = "http://127.0.0.1:%d" % srv.server_port
out = os.path.join(tempfile.mkdtemp(), "data")
api = c.Api("id", "secret", base, base + "/token")
seed = {"2840": ["Copper Bar", 10], "9999": ["Seed Only", 3]}

t1 = int(time.time()) - 7200
STATE["mod"] = email.utils.formatdate(t1, usegmt=True)
c.run(api, out, ["eu"], 50, seed)
meta = c.read_json(os.path.join(out, "meta.json"), {})
h = meta["regions"]["eu"]["houses"]
ok(h["110"]["ts"] == t1 and h["110"]["items"] == 3 and h["110"]["auctions"] == 6, "meta: house 110 read, stamped with Blizzard's time")
ok(h["112"]["empty"] is True, "meta: a house without auctions is marked empty")
idx = c.read_json(os.path.join(out, "eu", "110", "index.json"), {})
r = {row[0]: row for row in idx["rows"]}
ok(r[2770][1] == 28 and r[2770][2] == 170 and 7002 not in r, "index: lowest and units; bid-only left out")
sh = c.read_json(os.path.join(out, "eu", "110", "items", "%d.json" % (2770 % 64)), {})
ok(sh["2770"]["b"] == [[28, 50], [30, 120]] and sh["2770"]["h"] == [[t1, 28, 170]], "shard: order book and the hourly reading")
ok(sh["2770"]["d"][-1][0] == t1 // 86400, "shard: today's daily price")
en = c.read_json(os.path.join(out, "names-en.json"), {})
de = c.read_json(os.path.join(out, "names-de.json"), {})
pl = c.read_json(os.path.join(out, "names-pl.json"), {})
ok(en["7001"] == ["Bronze Sword", "uncommon", "inv_sword_04", 2] and de["7001"][0] == "Bronzeschwert", "names: API names in each language, icon and class")
ok(pl["7001"][0] == "Bronze Sword" and en["2840"][0] == "Copper Bar" and en["9999"][0] == "Seed Only", "names: Polish uses English; the seed fills what the API lacks")
vend = c.read_json(os.path.join(out, "vendor.json"), {})
ok(vend["7001"] == 900 and vend["2840"] == 10, "vendor prices from the API and the seed")
lua = open(os.path.join(out, "eu", "110", "mint", "Data.lua"), encoding="utf-8").read()
ok("OxgleMintFeed" in lua and '[2770]="28:170|28:50,30:120|' in lua and 'faction = "Alliance", rules = "PvP"' in lua, "mint: data file in the format Mint reads")
# same data again: 304, nothing changes
calls = api.calls
c.run(api, out, ["eu"], 50, seed)
ok(c.read_json(os.path.join(out, "eu", "110", "items", "%d.json" % (2770 % 64)), {})["2770"]["h"] == [[t1, 28, 170]], "unchanged house is not read twice")
# an hour later, a new reading
STATE["round"] = 2
t2 = t1 + 3600
STATE["mod"] = email.utils.formatdate(t2, usegmt=True)
c.run(api, out, ["eu"], 50, seed)
sh = c.read_json(os.path.join(out, "eu", "110", "items", "%d.json" % (2770 % 64)), {})
ok(len(sh["2770"]["h"]) == 2, "history: two hourly readings")
meta = c.read_json(os.path.join(out, "meta.json"), {})
ok(meta["regions"]["eu"]["houses"]["110"]["reads"] == [t1, t2], "meta: the readings of the last two days")
# crowd: one stray cheap auction is not the market
ok(c.crowd([[50, 1], [100, 40], [101, 30], [102, 30]]) == 100 and c.crowd([[10, 5], [20, 5], [30, 5]]) is None, "crowd price")
# history keeps a bounded number of days
items = {1: {"h": [], "d": [[d, 5, 5, 5] for d in range(100)]}}
c.merge(items, 101 * 86400, {1: (5, 1, [[5, 1]], 1)})
ok(len(items[1]["d"]) == c.DAYS_KEEP, "history: days are capped")
srv.shutdown()
print("ALL OK" if not fails else "%d FAILED" % fails)
sys.exit(1 if fails else 0)
