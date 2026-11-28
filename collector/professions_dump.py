"""Gathers the raw material for Mint's profession planner, to look at by hand:
every profession and recipe of WoW Forever from the Blizzard API, and the
wikitext of the recipe pages on warcraft.wiki.gg (CC BY-SA). Writes dump/."""
import os, json, base64, time, urllib.request, urllib.error, urllib.parse
import concurrent.futures as cf

OUT = "dump"
os.makedirs(OUT, exist_ok=True)
REGION = "eu"
UA = {"User-Agent": "0xgle-Mint-Market/1.0 (profession planner data; github.com/0xgle/mint-market)"}

cid, sec = os.environ["BLIZZARD_CLIENT_ID"], os.environ["BLIZZARD_CLIENT_SECRET"]
req = urllib.request.Request("https://oauth.battle.net/token", data=b"grant_type=client_credentials",
                             headers={"Authorization": "Basic " + base64.b64encode(f"{cid}:{sec}".encode()).decode()})
token = json.load(urllib.request.urlopen(req, timeout=30))["access_token"]


def api(path):
    url = f"https://{REGION}.api.blizzard.com{path}?namespace=static-forever-{REGION}"
    for attempt in range(4):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers={"Authorization": "Bearer " + token}), timeout=30)
            return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
        except Exception:
            pass
        time.sleep(1 + attempt)
    return None


profs = []
for p in (api("/data/wow/profession/index") or {}).get("professions", []):
    d = api(f"/data/wow/profession/{p['id']}") or {}
    prof = {"id": p["id"], "name": p["name"], "type": (d.get("type") or {}).get("type"), "tiers": []}
    for t in d.get("skill_tiers", []):
        td = api(f"/data/wow/profession/{p['id']}/skill-tier/{t['id']}") or {}
        tier = {"id": t["id"], "name": t.get("name"), "min": td.get("minimum_skill_level"),
                "max": td.get("maximum_skill_level"), "categories": []}
        for c in td.get("categories", []):
            tier["categories"].append({"name": c.get("name"), "recipes": [r["id"] for r in c.get("recipes", [])]})
        prof["tiers"].append(tier)
    profs.append(prof)

ids = sorted({r for p in profs for t in p["tiers"] for c in t["categories"] for r in c["recipes"]})


def one(rid):
    d = api(f"/data/wow/recipe/{rid}")
    if not d:
        return rid, None
    out = {"id": rid, "name": d.get("name"),
           "item": (d.get("crafted_item") or {}).get("id"),
           "qty": (d.get("crafted_quantity") or {}).get("value")
                  or (d.get("crafted_quantity") or {}).get("minimum"),
           "qmax": (d.get("crafted_quantity") or {}).get("maximum"),
           "r": [[x["reagent"]["id"], x["quantity"], x["reagent"].get("name")] for x in d.get("reagents", [])]}
    # anything else the API knows (rank, descriptions) is kept for a look
    out["extra"] = {k: v for k, v in d.items() if k not in ("_links", "id", "name", "media", "crafted_item",
                                                            "crafted_quantity", "reagents")}
    return rid, out


with cf.ThreadPoolExecutor(8) as pool:
    recipes = {rid: r for rid, r in pool.map(one, ids) if r}
json.dump({"professions": profs, "recipes": recipes}, open(f"{OUT}/api.json", "w"), indent=1)
print("api:", len(profs), "professions,", len(recipes), "recipes")

# the wiki: every page title that names Forever or Classic recipes of a profession
WIKI = "https://warcraft.wiki.gg/api.php"


def wiki(params):
    url = WIKI + "?" + urllib.parse.urlencode(dict(params, format="json"))
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60))


titles = []
for prefix in ["Forever ", "Classic "]:
    cont = {}
    while True:
        d = wiki(dict({"action": "query", "list": "allpages", "apprefix": prefix, "aplimit": "500"}, **cont))
        titles += [p["title"] for p in d["query"]["allpages"]]
        if "continue" not in d:
            break
        cont = d["continue"]
words = ("recipes", "patterns", "plans", "schematics", "formulae", "formulas", "first aid", "manuals")
pages = [t for t in titles if any(w in t.lower() for w in words)]
print("wiki pages:", pages)
os.makedirs(f"{OUT}/wiki", exist_ok=True)
for t in pages:
    url = "https://warcraft.wiki.gg/index.php?" + urllib.parse.urlencode({"title": t, "action": "raw"})
    try:
        text = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read().decode("utf-8")
        open(f"{OUT}/wiki/{t.replace(' ', '_').replace('/', '_')}.wiki", "w").write(text)
    except Exception as e:
        print("wiki fail", t, e)
    time.sleep(1)  # polite
