#!/usr/bin/env python3
# (c) 2026 0xgle. All rights reserved.
"""Mint Market collector: reads every WoW Forever auction house through the
Blizzard API once an hour and writes the static files the website serves.

  python collector/collect.py --out public/data [--regions eu,us]

Needs BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET. Standard library only.
The output folder is also the state: the next run reads it back, so history
grows from one run to the next (the workflow keeps it in the Actions cache and
falls back to the live site).
"""
import argparse
import base64
import concurrent.futures as cf
import email.utils
import gzip
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

VERSION = "1.0.0"
SHARDS = 64
LEVELS = 10          # order book levels kept per item
HOURS_KEEP = 48      # hourly readings kept per item
DAYS_KEEP = 45       # daily prices kept per item
NAME_LOCALES = ("en_US", "de_DE", "es_ES", "fr_FR")
LANGS = {"en": "en_US", "de": "de_DE", "es": "es_ES"}  # pl uses English item names: WoW has no Polish

# house id -> faction, ruleset; names come from the API when it gives them
HOUSES = {
    110: ("Alliance", "PvP"), 111: ("Alliance", "Normal"), 112: ("Alliance", "Hardcore"),
    113: ("Horde", "PvP"), 114: ("Horde", "Normal"), 115: ("Horde", "Hardcore"),
    116: ("Blackwater", "PvP"), 117: ("Blackwater", "Normal"), 118: ("Blackwater", "Hardcore"),
    119: ("Alliance", "RP"), 120: ("Horde", "RP"), 121: ("Blackwater", "RP"),
    123: ("Alliance", "RP PvP"), 124: ("Horde", "RP PvP"), 125: ("Blackwater", "RP PvP"),
}
# bar -> (bars made, [(ore, count)]): the ore table Mint uses
SMELT = {
    2840: (1, [(2770, 1)]), 3576: (1, [(2771, 1)]), 2842: (1, [(2775, 1)]), 3575: (1, [(2772, 1)]),
    3577: (1, [(2776, 1)]), 3860: (1, [(3858, 1)]), 6037: (1, [(7911, 1)]), 12359: (1, [(10620, 1)]),
    11371: (1, [(11370, 8)]),
}


def log(text):
    print(time.strftime("%H:%M:%S ") + text, flush=True)


class Api:
    def __init__(self, cid, secret, base=None, token_url="https://oauth.battle.net/token"):
        self.cid, self.secret, self.base, self.token_url = cid, secret, base, token_url
        self.token = None
        self.calls = 0

    def _http(self, url, headers=None, data=None, timeout=120, tries=4):
        req = urllib.request.Request(url, data=data, headers=dict(headers or {}))
        req.add_header("Accept-Encoding", "gzip")
        req.add_header("User-Agent", "0xgle-Mint-Market/" + VERSION)
        last = None
        for attempt in range(tries):
            try:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    body = r.read()
                    if r.headers.get("Content-Encoding") == "gzip":
                        body = gzip.decompress(body)
                    return r.status, r.headers, body
            except urllib.error.HTTPError as e:
                if e.code in (304, 404):
                    return e.code, e.headers, b""
                last = e.code
                if e.code in (401, 403):
                    raise SystemExit("Blizzard refused the keys (HTTP %d)" % e.code)
                if e.code != 429 and e.code < 500:
                    break
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                last = e
            if attempt + 1 < tries:
                time.sleep(2 * (attempt + 1))
        return 0, None, b""

    def login(self):
        basic = base64.b64encode(("%s:%s" % (self.cid, self.secret)).encode()).decode()
        status, _, body = self._http(self.token_url, {"Authorization": "Basic " + basic,
                                                      "Content-Type": "application/x-www-form-urlencoded"},
                                     data=b"grant_type=client_credentials")
        if status != 200:
            raise SystemExit("no access token (HTTP %d)" % status)
        self.token = json.loads(body)["access_token"]

    def get(self, region, path, namespace, since=None, timeout=120, tries=4):
        base = self.base or "https://%s.api.blizzard.com" % region
        url = "%s%s?namespace=%s-%s" % (base, path, namespace, region)
        headers = {"Authorization": "Bearer " + self.token}
        if since:
            headers["If-Modified-Since"] = since
        self.calls += 1
        status, head, body = self._http(url, headers, timeout=timeout, tries=tries)
        doc = None
        if status == 200 and body:
            try:
                doc = json.loads(body)
            except ValueError:
                doc = None
        return status, head, doc


# ------------------------------------------------------------------ parsing
def listings(doc):
    """(item id, unit price, quantity) for every auction with a buyout."""
    if not isinstance(doc, dict):
        return
    rows = doc.get("auctions")
    if isinstance(rows, dict):
        rows = rows.get("auctions")
    if not isinstance(rows, list):
        return
    for a in rows:
        if not isinstance(a, dict):
            continue
        item = a.get("item")
        iid = item.get("id") if isinstance(item, dict) else item
        if not isinstance(iid, int):
            continue
        qty = a.get("quantity") or 1
        unit = a.get("unit_price")
        if unit is None:
            buyout = a.get("buyout")
            if not buyout:
                continue
            unit = buyout // qty
        if isinstance(unit, int) and unit > 0 and isinstance(qty, int) and qty > 0:
            yield iid, unit, qty


def books(rows):
    """item -> (lowest, total quantity, [[price, qty], ...] cheapest first, auctions)"""
    per, count = {}, {}
    for iid, unit, qty in rows:
        d = per.setdefault(iid, {})
        d[unit] = d.get(unit, 0) + qty
        count[iid] = count.get(iid, 0) + 1
    out = {}
    for iid, d in per.items():
        book = sorted(d.items())
        out[iid] = (book[0][0], sum(d.values()), [[p, q] for p, q in book[:LEVELS]], count[iid])
    return out


def crowd(book):
    """The bottom of the crowd: the price where most of the book stands, so one
    stray cheap auction is not the market. None when there is no clear crowd."""
    total = sum(q for _, q in book)
    if total <= 0 or len(book) < 3:
        return None
    run, mid = 0, None
    for p, q in book:
        run += q
        if run * 2 >= total:
            mid = p
            break
    band = [(p, q) for p, q in book if mid * 0.90 <= p <= mid * 1.12]
    if sum(q for _, q in band) < total * 0.40:
        return None
    return band[0][0]


# -------------------------------------------------------------------- state
def shard_of(iid):
    return iid % SHARDS


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, path)


def load_house(folder):
    items = {}
    for s in range(SHARDS):
        for k, v in read_json(os.path.join(folder, "items", "%d.json" % s), {}).items():
            items[int(k)] = v
    return items


def merge(items, ts, book):
    """Add one reading. items[id] = {b: book, h: [[ts, low, qty]], d: [[day, low, mid, high]], t: ts}"""
    day = ts // 86400
    for iid, (low, qty, levels, _) in book.items():
        e = items.setdefault(iid, {"h": [], "d": []})
        e["b"], e["t"] = levels, ts
        h = [r for r in e["h"] if r[0] != ts and r[0] > ts - HOURS_KEEP * 3600]
        h.append([ts, low, qty])
        h.sort()
        e["h"] = h
    for iid, e in items.items():
        # today's price: low, middle and high of today's hourly lows
        today = [r[1] for r in e["h"] if r[0] // 86400 == day]
        if today:
            d = [r for r in e["d"] if r[0] != day]
            d.append([day, min(today), int(statistics.median(today)), max(today)])
            d.sort()
            e["d"] = d[-DAYS_KEEP:]
    # items gone for longer than the history keeps are dropped
    for iid in [i for i, e in items.items() if not e["h"] and (not e["d"] or e["d"][-1][0] < day - DAYS_KEEP)]:
        del items[iid]


def usual(e, today):
    """The usual price: the middle of the earlier days' prices, two days at least."""
    mids = [r[2] for r in e["d"] if r[0] < today][-14:]
    return int(statistics.median(mids)) if len(mids) >= 2 else None


def index_rows(items, ts):
    today = ts // 86400
    rows = []
    for iid, e in items.items():
        live = e.get("t") == ts
        if not live and not e["d"]:
            continue
        b = e.get("b") or []
        low = b[0][0] if live and b else None
        qty = e["h"][-1][2] if live and e["h"] else 0
        spark = [r[2] for r in e["d"]][-14:]
        rows.append([iid, low, qty, usual(e, today), len(e["d"]), crowd(b) if live else None, spark])
    return rows


def mint_lua(house_id, info, items, ts):
    """The data file 0xgle Mint reads (format 1)."""
    out = ["-- Written by Mint Market %s. Put this folder in Interface\\AddOns as 0xgleMintData." % VERSION,
           "OxgleMintFeed = {", "  v = 1, made = %d, region = %s," % (int(time.time()), json.dumps(info["region"])),
           "  houses = {",
           "    [%d] = { ts = %d, faction = %s, rules = %s, n = %d, items = {"
           % (house_id, ts, json.dumps(info["faction"]), json.dumps(info["rules"]), info.get("items", 0))]
    for iid in sorted(items):
        e = items[iid]
        head, book = "", ""
        if e.get("t") == ts and e.get("b"):
            head = "%d:%d" % (e["b"][0][0], e["h"][-1][2] if e["h"] else 0)
            book = ",".join("%d:%d" % (p, q) for p, q in e["b"])
        hist = ",".join("%d:%d" % (r[0], r[2]) for r in e["d"][-14:])
        out.append('      [%d]="%s|%s|%s",' % (iid, head, book, hist))
    out += ["    } },", "  },", "}", ""]
    return "\n".join(out)


def write_house(folder, house_id, info, items, ts):
    shards = {}
    for iid, e in items.items():
        shards.setdefault(shard_of(iid), {})[str(iid)] = e
    for s in range(SHARDS):
        write_json(os.path.join(folder, "items", "%d.json" % s), shards.get(s, {}))
    write_json(os.path.join(folder, "index.json"), {"ts": ts, "rows": index_rows(items, ts)})
    os.makedirs(os.path.join(folder, "mint"), exist_ok=True)
    with open(os.path.join(folder, "mint", "Data.lua"), "w", encoding="utf-8", newline="\n") as f:
        f.write(mint_lua(house_id, info, items, ts))


# -------------------------------------------------------------------- items
def lookup_items(api, region, ids, catalog, limit, budget=300):
    """Names, quality, class, vendor price and icon from the item API, a few
    hundred a run. Items the API does not know are tried again after a week."""
    now = int(time.time())
    todo = [i for i in ids if str(i) not in catalog or (catalog[str(i)].get("x") and now - catalog[str(i)].get("t", 0) > 7 * 86400)]
    todo = todo[:limit]
    if not todo:
        return 0

    deadline = time.time() + budget
    tally = {"ok": 0, "missing": 0, "failed": 0, "late": 0}

    def one(iid):
        if time.time() > deadline:
            tally["late"] += 1
            return iid, None
        status, _, doc = api.get(region, "/data/wow/item/%d" % iid, "static-forever", timeout=15, tries=2)
        if status == 404:
            tally["missing"] += 1
            return iid, {"x": 1, "t": now}
        if status != 200 or not doc:
            tally["failed"] += 1
            return iid, None
        tally["ok"] += 1
        name = doc.get("name")
        names = name if isinstance(name, dict) else {"en_US": name}
        e = {"n": {k: names[k] for k in NAME_LOCALES if names.get(k)}, "t": now}
        q = doc.get("quality") or {}
        e["q"] = (q.get("type") or "COMMON").lower() if isinstance(q, dict) else "common"
        c = doc.get("item_class") or {}
        e["c"] = c.get("id") if isinstance(c, dict) else None
        if isinstance(doc.get("sell_price"), int):
            e["s"] = doc["sell_price"]
        media = doc.get("media") or {}
        if isinstance(media, dict) and media.get("id"):
            ms, _, mdoc = api.get(region, "/data/wow/media/item/%d" % media["id"], "static-forever", timeout=15, tries=2)
            for a in (mdoc or {}).get("assets") or []:
                if a.get("key") == "icon" and isinstance(a.get("value"), str):
                    e["i"] = a["value"].rsplit("/", 1)[-1].rsplit(".", 1)[0]
        return iid, e

    with cf.ThreadPoolExecutor(8) as pool:
        for iid, e in pool.map(one, todo):
            if e is None:
                continue
            old = catalog.get(str(iid), {})
            if e.get("x") and old.get("n"):
                old["t"] = now  # keep what a seed gave
                continue
            catalog[str(iid)] = e
    log("item lookups: %(ok)d found, %(missing)d unknown to the API, %(failed)d failed, %(late)d left for next run" % tally)
    return tally["ok"] + tally["missing"]


def write_names(out, catalog, seed):
    """names-<lang>.json: id -> [name, quality, icon, item class]; vendor.json: id -> vendor price"""
    ids = set(int(k) for k in catalog) | set(int(k) for k in seed)
    for lang, loc in list(LANGS.items()) + [("pl", "en_US")]:
        names = {}
        for i in ids:
            e = catalog.get(str(i), {})
            s = seed.get(str(i))
            n = (e.get("n") or {}).get(loc) or (e.get("n") or {}).get("en_US") or (s and s[0])
            if n:
                names[str(i)] = [n, e.get("q", ""), e.get("i", ""), e.get("c")]
        write_json(os.path.join(out, "names-%s.json" % lang), names)
    vendor = {}
    for i in ids:
        e = catalog.get(str(i), {})
        s = seed.get(str(i))
        v = e.get("s") if e.get("s") is not None else (s[1] if s and len(s) > 1 else None)
        if v:
            vendor[str(i)] = v
    write_json(os.path.join(out, "vendor.json"), vendor)


# ---------------------------------------------------------------------- run
def run(api, out, regions, lookups, seed):
    meta = read_json(os.path.join(out, "meta.json"), {"regions": {}})
    catalog = read_json(os.path.join(out, "catalog.json"), {})
    api.login()
    seen_ids = set()
    for region in regions:
        status, _, doc = api.get(region, "/data/wow/ruleset/1/auctions/", "dynamic-forever")
        listed = []
        for h in (doc or {}).get("auctions", []) if status == 200 else []:
            hid = h.get("id")
            name = h.get("name")
            if isinstance(name, dict):
                name = name.get("en_US") or next(iter(name.values()), "")
            if isinstance(hid, int):
                listed.append((hid, name))
        if not listed:
            listed = [(h, None) for h in HOUSES]
        rmeta = meta["regions"].setdefault(region, {"houses": {}})

        def fetch(entry):
            hid, name = entry
            hm = rmeta["houses"].get(str(hid), {})
            base = "/data/wow/ruleset/1/auctions/%d" % hid
            s1, head, d1 = api.get(region, base, "dynamic-forever", hm.get("modified"))
            if s1 == 304:
                return hid, name, None, hm.get("modified")
            if s1 != 200 or d1 is None or "auctions" not in d1:
                return hid, name, False, None
            rows = list(listings(d1))
            s2, _, d2 = api.get(region, base + "/commodities", "dynamic-forever")
            if s2 == 200 and d2:
                rows += list(listings(d2))
            return hid, name, rows, head.get("Last-Modified") if head else None

        with cf.ThreadPoolExecutor(4) as pool:
            results = list(pool.map(fetch, listed))
        for hid, name, rows, modified in results:
            faction, rules = HOUSES.get(hid, ("", ""))
            hm = rmeta["houses"].setdefault(str(hid), {})
            hm.update({"id": hid, "name": name or ("%s %s" % (faction, rules)).strip(), "faction": faction, "rules": rules})
            folder = os.path.join(out, region, str(hid))
            if rows is False:
                hm["empty"] = True
                continue
            if rows is None:
                log("%s %d: nothing newer" % (region, hid))
                continue
            ts = int(time.time())
            if modified:
                try:
                    ts = int(email.utils.parsedate_to_datetime(modified).timestamp())
                except (TypeError, ValueError):
                    pass
            book = books(rows)
            if not book:
                hm["empty"] = True
                continue
            items = load_house(folder)
            merge(items, ts, book)
            info = {"region": region, "faction": faction, "rules": rules, "items": len(book)}
            write_house(folder, hid, info, items, ts)
            seen_ids.update(book)
            hm.update({"modified": modified, "ts": ts, "items": len(book), "auctions": sum(b[3] for b in book.values()),
                       "units": sum(b[1] for b in book.values()),
                       "value": sum(b[0] * b[1] for b in book.values()), "empty": False})
            reads = [t for t in hm.get("reads", []) if t > ts - 48 * 3600]
            if ts not in reads:
                reads.append(ts)
            hm["reads"] = sorted(reads)
            log("%s %d: %d items, %d auctions" % (region, hid, len(book), hm["auctions"]))
    looked = lookup_items(api, regions[0], sorted(seen_ids), catalog, lookups)
    write_json(os.path.join(out, "catalog.json"), catalog)
    write_names(out, catalog, seed)
    meta["made"] = int(time.time())
    meta["version"] = VERSION
    meta["smelt"] = {str(k): v for k, v in SMELT.items()}
    write_json(os.path.join(out, "meta.json"), meta)
    log("done: %d API calls, %d items looked up" % (api.calls, looked))


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("--out", default="public/data")
    p.add_argument("--regions", default="eu,us")
    p.add_argument("--lookups", type=int, default=1500)
    p.add_argument("--seed", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "seed", "names.json"))
    a = p.parse_args(argv)
    cid, secret = os.environ.get("BLIZZARD_CLIENT_ID"), os.environ.get("BLIZZARD_CLIENT_SECRET")
    if not cid or not secret:
        raise SystemExit("set BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET")
    api = Api(cid, secret, os.environ.get("BLIZZARD_API_BASE"), os.environ.get("BLIZZARD_TOKEN_URL", "https://oauth.battle.net/token"))
    run(api, a.out, [r.strip() for r in a.regions.split(",") if r.strip()], a.lookups, read_json(a.seed, {}))


if __name__ == "__main__":
    main()
