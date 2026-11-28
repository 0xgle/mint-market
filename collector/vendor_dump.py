"""Vendor prices from the item API for the ids in dev/vendor-ids.txt, to check
Mint's vendor prices against what the game really pays. Writes dump/vendor.json:
id -> [name, sell_price, purchase_price]."""
import os, json, base64, time, urllib.request, urllib.error
import concurrent.futures as cf

OUT = "dump"
os.makedirs(OUT, exist_ok=True)
REGION = "eu"
UA = "0xgle-Mint-Market/1.0 (vendor price check; github.com/0xgle/mint-market)"

cid, sec = os.environ["BLIZZARD_CLIENT_ID"], os.environ["BLIZZARD_CLIENT_SECRET"]
req = urllib.request.Request("https://oauth.battle.net/token", data=b"grant_type=client_credentials",
                             headers={"Authorization": "Basic " + base64.b64encode(f"{cid}:{sec}".encode()).decode(),
                                      "User-Agent": UA})
token = json.load(urllib.request.urlopen(req, timeout=30))["access_token"]


def item(i):
    url = f"https://{REGION}.api.blizzard.com/data/wow/item/{i}?namespace=static-forever-{REGION}&locale=en_US"
    for attempt in range(4):
        try:
            r = urllib.request.urlopen(urllib.request.Request(
                url, headers={"Authorization": "Bearer " + token, "User-Agent": UA}), timeout=20)
            d = json.load(r)
            return i, [d.get("name"), d.get("sell_price"), d.get("purchase_price")]
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return i, None
        except Exception:
            pass
        time.sleep(1 + attempt)
    return i, False


ids = [int(x) for x in open("dev/vendor-ids.txt").read().split()]
out, missing, failed = {}, 0, 0
with cf.ThreadPoolExecutor(16) as pool:
    for i, v in pool.map(item, ids):
        if v is None:
            missing += 1
        elif v is False:
            failed += 1
        else:
            out[str(i)] = v
with open(os.path.join(OUT, "vendor.json"), "w") as f:
    json.dump(out, f, separators=(",", ":"))
print(f"{len(out)} items, {missing} not in the API, {failed} failed")
