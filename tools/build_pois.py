#!/usr/bin/env python3
"""Verpflegungs-Orte entlang der ganzen Route vorab aus OpenStreetMap holen.

Liest die Route (lat/lon alle 0,25 km) aus index.html, fragt Overpass in
Gruppen von 5 Kästen à 5 km Strecke (wie die App) und schreibt pois.json:
  {"built": "JJJJ-MM-TT", "blocks": <Anzahl 5-km-Blöcke>,
   "e": [["n123", lat, lon, kategorie, name, opening_hours, adresse], ...]}
Kategorien wie in der App: 0 Wasser, 1 Bäckerei, 2 Metzgerei, 3 Imbiss,
4 Restaurant, 5 Tankstelle, 6 Supermarkt/Laden, 7 Café, 8 Friedhof.
Die App rechnet km und Abstand zur Strecke selbst aus.
Überlastete Server: geduldig abwechselnd und mit wachsenden Pausen neu versuchen.
Fortsetzbar: "done" listet die fertigen Blöcke; nach TIME_BUDGET Sekunden wird der
Zwischenstand gespeichert und das Skript endet mit Exit 3 (die Action startet sich neu).
Mit --neu wird von vorn begonnen.
"""
import json, math, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone

BLK, GROUP, MAX = 20, 5, 300
TIME_BUDGET = 95 * 60
ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]


def load_route(path="index.html"):
    s = open(path, encoding="utf-8").read()
    i = s.index("const DATA = ") + len("const DATA = ")
    d, _ = json.JSONDecoder().raw_decode(s[i:])
    def und(x):
        a, o = 0, []
        for v in x.split(","):
            a += int(v); o.append(a / 1e5)
        return o
    return list(zip(und(d["lat"]), und(d["lon"])))


def cat(t):
    a, s = t.get("amenity"), t.get("shop")
    if a in ("drinking_water", "water_point"): return 0
    if t.get("man_made") == "water_tap" and t.get("drinking_water") != "no": return 0
    if t.get("natural") == "spring" and t.get("drinking_water") == "yes": return 0
    if s in ("bakery", "pastry"): return 1
    if s == "butcher": return 2
    if a == "fast_food": return 3
    if a in ("restaurant", "pub", "biergarten", "food_court"): return 4
    if a == "fuel": return 5
    if s in ("supermarket", "convenience", "general"): return 6
    if a == "cafe": return 7
    if a == "grave_yard" or t.get("landuse") == "cemetery": return 8
    return -1


def box(route, b):
    seg = route[b * BLK:b * BLK + BLK + 1]
    la = [p[0] for p in seg]; lo = [p[1] for p in seg]
    return f"({min(la)-0.0042:.5f},{min(lo)-0.0066:.5f},{max(la)+0.0042:.5f},{max(lo)+0.0066:.5f})"


def query(route, blocks, state):
    st = []
    for b in blocks:
        x = box(route, b)
        st.append(f'nwr{x}[amenity~"^(drinking_water|water_point|fast_food|restaurant|pub|biergarten|food_court|fuel|cafe|grave_yard)$"];'
                  f'nwr{x}[shop~"^(bakery|pastry|butcher|supermarket|convenience|general)$"];'
                  f'node{x}[man_made=water_tap];node{x}[natural=spring][drinking_water=yes];way{x}[landuse=cemetery];')
        # Ortsnamen in größerem Umkreis: für Läden ohne Adresse (Google-Maps-Link sucht sonst um den eigenen Standort)
        s, w, n, e = (float(v) for v in x[1:-1].split(","))
        st.append(f'node({s-0.03:.5f},{w-0.045:.5f},{n+0.03:.5f},{e+0.045:.5f})[place~"^(city|town|village|hamlet)$"][name];')
    q = f"[out:json][timeout:120];({''.join(st)});out center tags;"
    data = urllib.parse.urlencode({"data": q}).encode()
    for attempt in range(20):
        url = ENDPOINTS[(state["best"] + attempt) % len(ENDPOINTS)]
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "rtp-renn-pois/1.0 (github.com/christianmuck78/RTP-Renn)"})
            with urllib.request.urlopen(req, timeout=150) as r:
                body = r.read()
            els = json.loads(body)["elements"]
            state["best"] = ENDPOINTS.index(url)
            return els
        except Exception as e:  # noqa
            print(f"    {url.split('/')[2]}: {str(e)[:80]}", file=sys.stderr, flush=True)
            time.sleep(min(120, 10 + 10 * attempt))
    return None


def addr(t, near=""):
    """Adresse aus OSM-Tags: „Straße 12, 12345 Ort“ (so viel, wie da ist), wie osmAddr in der App.
    Fehlt der Ort, kommt der nächstgelegene Ortsname dazu (near)."""
    st = f"{t.get('addr:street') or t.get('addr:place') or ''} {t.get('addr:housenumber', '')}".strip()
    town = f"{t.get('addr:postcode', '')} {t.get('addr:city') or (t.get('addr:place', '') if t.get('addr:street') else '') or near}".strip()
    return ", ".join(x for x in (st, town) if x)


PLACE_W = {"city": 1, "town": 1, "village": 1, "hamlet": 3}  # Weiler zählen dreifach so weit weg, wie in der App


def near_town(places, la, lo, maxd=5000):
    best, bd, cl = "", float("inf"), math.cos(math.radians(la))
    for nm, pa, po, w in places:
        d = math.hypot(pa - la, (po - lo) * cl) * 111195
        if d <= maxd and d * w < bd: best, bd = nm, d * w
    return best


def main():
    route = load_route()
    n = len(route); nb = math.ceil((n - 1) / BLK)
    cl = math.cos(math.radians(sum(p[0] for p in route) / n))
    state = {"best": 0}
    out, done = {}, set()
    if "--neu" not in sys.argv:
        try:
            old = json.load(open("pois.json", encoding="utf-8"))
            if old.get("blocks") == nb:
                out = {e[0]: e for e in old["e"]}; done = set(old.get("done", range(nb)))
                print(f"setze fort: {len(done)} von {nb} Blöcken fertig", file=sys.stderr)
        except FileNotFoundError:
            pass
    def save():
        res = {"built": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "blocks": nb, "done": sorted(done), "e": sorted(out.values())}
        with open("pois.json", "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    t0 = time.time()
    for g in range(0, nb, GROUP):
        blocks = list(range(g, min(nb, g + GROUP)))
        if all(b in done for b in blocks): continue
        if time.time() - t0 > TIME_BUDGET:
            save(); print(f"Zeit um: {len(done)} von {nb} Blöcken fertig, geht im nächsten Lauf weiter", file=sys.stderr)
            sys.exit(3)
        els = query(route, blocks, state)
        if els is None:
            save(); print("Overpass nicht erreichbar, Zwischenstand gespeichert", file=sys.stderr); sys.exit(3)
        pts = route[max(0, g * BLK - BLK):min(n, (g + GROUP) * BLK + BLK + 1)]
        kept = 0
        places = [(e["tags"]["name"], e["lat"], e["lon"], PLACE_W[e["tags"].get("place")]) for e in els
                  if e.get("type") == "node" and e.get("tags", {}).get("name") and e["tags"].get("place") in PLACE_W]
        for e in els:
            t = e.get("tags", {}); c = cat(t)
            if c < 0: continue
            la, lo = (e["lat"], e["lon"]) if "lat" in e else (e["center"]["lat"], e["center"]["lon"])
            # nur behalten, was höchstens ~350 m neben einem Streckenpunkt liegt (App rechnet genau)
            if not any(math.hypot((a - la) * 111195, (b - lo) * 111195 * cl) < MAX + 180 for a, b in pts): continue
            name = t.get("name") or t.get("brand") or t.get("operator") or ""
            oh = f"saisonal: {t['seasonal']}" if c == 0 and t.get("seasonal") else t.get("opening_hours", "")
            out[e["type"][0] + str(e["id"])] = [e["type"][0] + str(e["id"]), round(la, 5), round(lo, 5), c, name, oh, addr(t, near_town(places, la, lo))]
            kept += 1
        print(f"km {g*5:>4}–{min(nb, g+GROUP)*5:<4} {len(els):4} Treffer, {kept:4} an der Strecke ({time.time()-t0:.0f} s)", file=sys.stderr, flush=True)
        done.update(blocks)
        if len(done) % 50 < GROUP: save()
        time.sleep(2)
    save()
    from collections import Counter
    print(len(out), "Orte", sorted(Counter(v[3] for v in out.values()).items()), file=sys.stderr)


if __name__ == "__main__":
    main()
