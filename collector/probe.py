"""Prints what the Blizzard API offers about professions and recipes for WoW
Forever. Run by hand from the Actions tab; writes nothing."""
import os, json, base64, urllib.request, urllib.error

REGION = "eu"
cid, sec = os.environ["BLIZZARD_CLIENT_ID"], os.environ["BLIZZARD_CLIENT_SECRET"]
req = urllib.request.Request("https://oauth.battle.net/token", data=b"grant_type=client_credentials",
                             headers={"Authorization": "Basic " + base64.b64encode(f"{cid}:{sec}".encode()).decode()})
token = json.load(urllib.request.urlopen(req, timeout=30))["access_token"]


def get(path, ns):
    url = f"https://{REGION}.api.blizzard.com{path}?namespace={ns}-{REGION}&locale=en_US"
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, headers={"Authorization": "Bearer " + token}), timeout=30)
        return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, None


def short(d, n=900):
    return json.dumps(d)[:n] if d is not None else "-"


for ns in ["static-forever", "static-classic1x", "static-classic"]:
    s, d = get("/data/wow/profession/index", ns)
    print(f"\n== {ns} profession/index: {s}")
    print(short(d))
    if s == 200 and d:
        for p in d.get("professions", [])[:3]:
            s2, d2 = get(f"/data/wow/profession/{p['id']}", ns)
            print(f"-- profession {p['id']} {p.get('name')}: {s2}")
            print(short(d2, 1500))
            for tier in (d2 or {}).get("skill_tiers", [])[:1]:
                s3, d3 = get(f"/data/wow/profession/{p['id']}/skill-tier/{tier['id']}", ns)
                print(f"-- skill-tier {tier['id']}: {s3}")
                print(short(d3, 1500))
                for cat in (d3 or {}).get("categories", [])[:1]:
                    for rec in cat.get("recipes", [])[:2]:
                        s4, d4 = get(f"/data/wow/recipe/{rec['id']}", ns)
                        print(f"-- recipe {rec['id']}: {s4}")
                        print(short(d4, 1500))
# known Classic recipe and item ids, straight
for ns in ["static-forever", "static-classic"]:
    for path in ["/data/wow/recipe/1", "/data/wow/item/2840", "/data/wow/spell/2657", "/data/wow/item/2589"]:
        s, d = get(path, ns)
        print(f"\n{ns} {path}: {s} {short(d, 600)}")
