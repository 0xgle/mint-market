#!/usr/bin/env python3
# (c) 2026 0xgle. All rights reserved.
"""Rebuild the data folder from the live site when the Actions cache is empty,
so history survives a lost cache.  python collector/restore.py public/data https://<site>"""
import concurrent.futures as cf, json, os, sys, urllib.request

def get(url):
    try:
        with urllib.request.urlopen(url, timeout=60) as r:
            return r.read()
    except Exception:
        return None

def save(out, rel, body):
    path = os.path.join(out, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(body)

def main(out, site):
    site = site.rstrip("/") + "/data/"
    meta = get(site + "meta.json")
    if not meta:
        print("no live site yet: starting with empty history")
        return
    save(out, "meta.json", meta)
    rels = ["catalog.json"]
    for region, r in json.loads(meta).get("regions", {}).items():
        for hid, h in r.get("houses", {}).items():
            if not h.get("empty"):
                rels += ["%s/%s/items/%d.json" % (region, hid, s) for s in range(64)]
    with cf.ThreadPoolExecutor(16) as pool:
        for rel, body in zip(rels, pool.map(lambda r: get(site + r), rels)):
            if body:
                save(out, rel, body)
    print("restored %d files from the live site" % len(rels))

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
