"""Builds Mint's profession data from the dump (professions_dump.py):
recipes, reagents and products from the Blizzard API; learn level, source and
skill colours from warcraft.wiki.gg (CC BY-SA 3.0, credited in the addon).

Forever moved recipes down: a recipe is orange from the level it is learnt at,
and its yellow, green and gray levels moved down by as much as the learn level
did against Classic. A recipe new in Forever has no Classic row: its colours
stay unknown until Mint sees them in the profession window."""
import json, os, re, sys, collections

DUMP = sys.argv[1] if len(sys.argv) > 1 else "dump"
OUT = sys.argv[2] if len(sys.argv) > 2 else "professions.json"

api = json.load(open(os.path.join(DUMP, "api.json")))
WIKI = os.path.join(DUMP, "wiki")

PROF_PAGES = {  # skill line: (Forever page, Classic page)
    197: ("Forever_tailoring_patterns", "Classic_tailoring_patterns"),
    165: ("Forever_leatherworking_patterns", "Classic_leatherworking_patterns"),
    164: ("Forever_blacksmithing_plans", "Classic_blacksmithing_plans"),
    171: ("Forever_alchemy_recipes", "Classic_alchemy_recipes"),
    202: ("Forever_engineering_schematics", "Classic_engineering_schematics"),
    333: ("Forever_enchanting_formulas", "Classic_enchanting_formulas"),
    185: ("Forever_cooking_recipes", "Classic_cooking_recipes"),
    129: ("Forever_first_aid_recipes", None),
}


def norm(s):
    s = re.sub(r"<[^>]+>", "", s or "")
    s = s.replace("’", "'").replace("&#39;", "'").strip().lower()
    s = re.sub(r"\s+", " ", s)
    return s


def link_text(cell):
    """[[Target|Shown]] or [[Target]] -> the first link's target; else plain text"""
    m = re.search(r"\[\[([^\]|#]+)(?:\|([^\]]+))?\]\]", cell)
    if m:
        return m.group(1).strip()
    m = re.search(r"\{\{\s*(?:item|spell|enchant|recipe)[^|}]*\|([^|}]+)", cell, re.I)
    if m:
        return m.group(1).strip()
    return re.sub(r"\{\{[^}]*\}\}|'''?|\[\[|\]\]", "", cell).strip()


def rows(text):
    """the cells of every table row, as lists of strings"""
    out = []
    for block in re.split(r"\n\|-[^\n]*", text):
        lines = [l for l in block.split("\n") if l.startswith("|") and not l.startswith("|}") and not l.startswith("|+")]
        if not lines:
            continue
        cells = []
        for l in lines:
            cells += [c.strip() for c in l[1:].split("||")]
        out.append(cells)
    return out


def source_of(cell):
    c = cell.lower()
    for key, code in (("trainer", "T"), ("vendor", "V"), ("drop", "D"), ("quest", "Q"), ("world", "D"),
                      ("reputation", "R"), ("favor", "F"), ("crafted", "C"), ("starting", "B"), ("learned", "B")):
        if key in c:
            return code
    return "?"


def classic_rows(page):
    """name -> (orange, yellow, green, gray, source)"""
    out = {}
    if not page:
        return out
    path = os.path.join(WIKI, page + ".wiki")
    if not os.path.exists(path):
        return out
    text = open(path, encoding="utf-8").read()
    for cells in rows(text):
        joined = " || ".join(cells)
        m = re.search(r"RecipeTable/Difficulty\|(\d+)\|(\d+)\|(\d+)\|(\d+)", joined)
        if not m or not cells:
            continue
        name = link_text(cells[0])
        out[norm(name)] = tuple(int(x) for x in m.groups()) + (source_of(cells[-1]),)
    return out


def forever_rows(page):
    """name -> (learn level, source, new in Forever, rank section)"""
    out = {}
    path = os.path.join(WIKI, page + ".wiki")
    if not os.path.exists(path):
        return out
    text = open(path, encoding="utf-8").read()
    section = ""
    for part in re.split(r"(\n=+[^=\n]+=+\s*\n)", text):
        h = re.match(r"\n=+\s*([^=\n]+?)\s*=+", part)
        if h:
            section = h.group(1)
            continue
        for cells in rows(part):
            if len(cells) < 3:
                continue
            name = link_text(cells[0])
            skill = re.search(r"\d+", cells[1] or "")
            if not name or not skill:
                continue
            new = "new" in " ".join(cells).lower() and "old" not in (cells[3] if len(cells) > 3 else "").lower()
            out[norm(name)] = (int(skill.group()), source_of(cells[-1]), new, section)
    return out


profs = {p["id"]: p for p in api["professions"]}
recipes = api["recipes"]
result = {"made": None, "source": "Blizzard API (static-forever) + warcraft.wiki.gg (CC BY-SA 3.0)", "professions": {}}
report = collections.OrderedDict()
for line, (fpage, cpage) in PROF_PAGES.items():
    p = profs.get(line)
    if not p:
        continue
    classic = classic_rows(cpage)
    forever = forever_rows(fpage)
    name = p["name"]["en_US"] if isinstance(p["name"], dict) else p["name"]
    entry = {"name": name, "recipes": {}}
    stats = collections.Counter()
    seen = set()
    for t in p["tiers"]:
        for c in t["categories"]:
            for rid in c["recipes"]:
                r = recipes.get(str(rid))
                if not r or rid in seen:
                    continue
                seen.add(rid)
                rname = r["name"]["en_US"] if isinstance(r["name"], dict) else r["name"]
                key = norm(rname)
                f, k = forever.get(key), classic.get(key)
                rec = {"name": rname, "cat": (c["name"] or {}).get("en_US") if isinstance(c["name"], dict) else c["name"],
                       "out": r["item"], "n": r["qty"] or 1, "r": [[x[0], x[1]] for x in r["r"]]}
                if r.get("qmax"):
                    rec["n"] = (rec["n"] + r["qmax"]) / 2
                if f:
                    rec["learn"], rec["src"] = f[0], f[1]
                    if f[2]:
                        rec["new"] = True
                    stats["forever"] += 1
                if k:
                    o, y, g, gr, csrc = k
                    learn = rec.get("learn", o)
                    shift = o - learn
                    if shift < 0:
                        shift = 0  # Forever raised it: keep Classic colours, learn later
                    rec["t"] = [learn, y - shift, g - shift, gr - shift]
                    rec.setdefault("src", csrc)
                    stats["colours"] += 1
                else:
                    stats["no colours"] += 1
                if not f and not k:
                    stats["unknown"] += 1
                entry["recipes"][str(rid)] = rec
    stats["recipes"] = len(entry["recipes"])
    stats["wiki forever rows"] = len(forever)
    stats["wiki classic rows"] = len(classic)
    report[name] = dict(stats)
    result["professions"][str(line)] = entry

json.dump(result, open(OUT, "w"), indent=1)
for k, v in report.items():
    print(k, v)
