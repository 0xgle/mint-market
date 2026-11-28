# Builds the website's data folder from a Mint Collector database (mint.db),
# so the site can be previewed with real prices before the first server run.
import os, sqlite3, sys, json, time
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "collector"))
import collect as c

def main(db_path, out, house=110, region="eu"):
    db = sqlite3.connect(db_path)
    ts = db.execute("SELECT MAX(ts) FROM snapshot WHERE house = ?", (house,)).fetchone()[0]
    items = {}
    for iid, day, low, mid, high in db.execute("SELECT item, day, low, mid, high FROM daily WHERE house = ? ORDER BY day", (house,)):
        items.setdefault(iid, {"h": [], "d": []})["d"].append([day, low, mid, high])
    for iid, t, low, qty in db.execute("SELECT item, ts, low, qty FROM price WHERE house = ? ORDER BY ts", (house,)):
        items.setdefault(iid, {"h": [], "d": []})["h"].append([t, low, qty])
    book = {}
    for iid, t, low, qty, b in db.execute("SELECT item, ts, low, qty, book FROM latest WHERE house = ?", (house,)):
        if t == ts and b:
            levels = [[int(x) for x in lv.split(":")] for lv in b.split(",")][:c.LEVELS]
            book[iid] = (low, qty, levels, 1)
    c.merge(items, ts, book)
    folder = os.path.join(out, region, str(house))
    faction, rules = c.HOUSES[house]
    c.write_house(folder, house, {"region": region, "faction": faction, "rules": rules, "items": len(book)}, items, ts)
    seed = c.read_json(os.path.join(os.path.dirname(__file__), "..", "collector", "seed", "names.json"), {})
    c.write_names(out, {}, seed)
    reads = [r for (r,) in db.execute("SELECT ts FROM snapshot WHERE house = ?", (house,))]
    hm = {"id": house, "name": "%s %s" % (faction, rules), "faction": faction, "rules": rules, "ts": ts,
          "items": len(book), "auctions": sum(b[3] for b in book.values()), "units": sum(b[1] for b in book.values()),
          "value": sum(b[0] * b[1] for b in book.values()), "reads": reads, "empty": False}
    houses = {str(house): hm}
    for hid, (f, r) in c.HOUSES.items():
        if hid != house:
            houses[str(hid)] = {"id": hid, "name": "%s %s" % (f, r), "faction": f, "rules": r, "empty": True}
    c.write_json(os.path.join(out, "meta.json"), {"made": int(time.time()), "version": c.VERSION,
                 "regions": {region: {"houses": houses}}, "smelt": {str(k): v for k, v in c.SMELT.items()}})
    print("house", house, "items", len(items), "with book", len(book))

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
