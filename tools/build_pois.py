#!/usr/bin/env python3
"""Verpflegungs-Orte entlang der Route aus OpenStreetMap (Overpass) holen.

Liest die Route (lat/lon alle 0,25 km) aus index.html, fragt Overpass in
Abschnitten von 100 km nach allem bis 300 m neben der Strecke und schreibt
pois.json für den Reiter „Verpflegung“.

Format pois.json:
  {"built": "...", "src": "OpenStreetMap", "max": 300,
   "cats": [...],
   "p": [[km*10, abstand_m, cat_index, lat*1e5, lon*1e5, name, opening_hours], ...]}
Ein Ort, an dem die Route zweimal vorbeiführt, steht zweimal drin (je km).
"""
import json, math, re, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone

MAX = 300          # Meter neben der Strecke
CHUNK_KM = 100
ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
CATS = ["wasser", "baeckerei", "metzgerei", "imbiss", "restaurant", "tankstelle", "supermarkt", "cafe", "friedhof"]


def load_route(path):
    s = open(path, encoding="utf-8").read()
    i = s.index("const DATA = ") + len("const DATA = ")
    d, _ = json.JSONDecoder().raw_decode(s[i:])
    def undelta(x):
        a, out = 0, []
        for v in x.split(","):
            a += int(v); out.append(a)
        return out
    lat, lon = undelta(d["lat"]), undelta(d["lon"])
    return d["step"], [(a / 1e5, b / 1e5) for a, b in zip(lat, lon)]


def category(t):
    a, s = t.get("amenity"), t.get("shop")
    if a in ("drinking_water", "water_point"): return "wasser"
    if t.get("man_made") == "water_tap" and t.get("drinking_water") != "no": return "wasser"
    if t.get("natural") == "spring" and t.get("drinking_water") == "yes": return "wasser"
    if s in ("bakery", "pastry"): return "baeckerei"
    if s == "butcher": return "metzgerei"
    if a == "fast_food": return "imbiss"
    if a in ("restaurant", "pub", "biergarten", "food_court"): return "restaurant"
    if a == "fuel": return "tankstelle"
    if s in ("supermarket", "convenience", "general"): return "supermarkt"
    if a == "cafe": return "cafe"
    if a == "grave_yard" or t.get("landuse") == "cemetery": return "friedhof"
    return None


def query(coords):
    line = ",".join(f"{a:.5f},{b:.5f}" for a, b in coords)
    ar = f"(around:{MAX},{line})"
    q = f"""[out:json][timeout:300];
(
  nwr{ar}[amenity~"^(drinking_water|water_point|fast_food|restaurant|pub|biergarten|food_court|fuel|cafe|grave_yard)$"];
  nwr{ar}[shop~"^(bakery|pastry|butcher|supermarket|convenience|general)$"];
  node{ar}[man_made=water_tap];
  node{ar}[natural=spring][drinking_water=yes];
  way{ar}[landuse=cemetery];
);
out center tags;"""
    data = urllib.parse.urlencode({"data": q}).encode()
    last = None
    for attempt in range(6):
        url = ENDPOINTS[attempt % len(ENDPOINTS)]
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "rtp-renn-pois/1.0 (github.com/christianmuck78/RTP-Renn)"})
            with urllib.request.urlopen(req, timeout=360) as r:
                return json.load(r)["elements"]
        except Exception as e:  # noqa
            last = e
            print(f"  {url}: {e}, neuer Versuch", file=sys.stderr)
            time.sleep(20 + 20 * attempt)
    raise SystemExit(f"Overpass nicht erreichbar: {last}")


def main():
    step, route = load_route("index.html")
    n = len(route)
    per = int(CHUNK_KM / step)
    elems = {}
    for k in range(0, n - 1, per):
        part = route[k:min(n, k + per + 1)]
        print(f"km {k*step:.0f}–{min(n-1, k+per)*step:.0f}: ", end="", file=sys.stderr, flush=True)
        got = query(part)
        print(len(got), file=sys.stderr)
        for e in got:
            elems[(e["type"], e["id"])] = e
        time.sleep(5)

    # Abstand zu allen Routenpunkten; je Vorbeifahrt (zusammenhängender Lauf < MAX) ein Eintrag
    lat0 = sum(a for a, _ in route) / n
    cl = math.cos(math.radians(lat0))
    R = [(a * 111195.0, b * 111195.0 * cl) for a, b in route]
    out = []
    for e in elems.values():
        t = e.get("tags", {})
        c = category(t)
        if not c: continue
        la, lo = (e["lat"], e["lon"]) if "lat" in e else (e["center"]["lat"], e["center"]["lon"])
        y, x = la * 111195.0, lo * 111195.0 * cl
        runs, cur = [], None
        for i, (ry, rx) in enumerate(R):
            if abs(ry - y) > MAX * 1.5 or abs(rx - x) > MAX * 1.5:
                if cur: runs.append(cur); cur = None
                continue
            d = math.hypot(ry - y, rx - x)
            if d <= MAX * 1.2:
                if cur and i - cur[2] <= 4:
                    cur[2] = i
                    if d < cur[1]: cur[0], cur[1] = i, d
                else:
                    if cur: runs.append(cur)
                    cur = [i, d, i]
        if cur: runs.append(cur)
        if not runs: continue
        name = t.get("name") or t.get("brand") or t.get("operator") or ""
        if c == "friedhof" and not t.get("name"): name = ""
        oh = t.get("opening_hours", "")
        if c == "wasser": oh = t.get("seasonal") and f"saisonal: {t['seasonal']}" or oh
        for i, d, _ in runs:
            # Abstand zum Segment statt zum Punkt (Punkte alle 250 m)
            best = d
            for j in (i - 1, i):
                if 0 <= j < n - 1:
                    (ay, ax), (by, bx) = R[j], R[j + 1]
                    vy, vx = by - ay, bx - ax
                    L = vy * vy + vx * vx or 1
                    f = max(0, min(1, ((y - ay) * vy + (x - ax) * vx) / L))
                    best = min(best, math.hypot(ay + f * vy - y, ax + f * vx - x))
            if best > MAX: continue
            out.append([round(i * step * 10), round(best), CATS.index(c), round(la * 1e5), round(lo * 1e5), name, oh])
    out.sort(key=lambda p: (p[0], p[1]))
    res = {"built": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "src": "OpenStreetMap", "max": MAX, "cats": CATS, "p": out}
    with open("pois.json", "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    from collections import Counter
    print(len(out), "Einträge", dict(Counter(CATS[p[2]] for p in out)), file=sys.stderr)


if __name__ == "__main__":
    main()
