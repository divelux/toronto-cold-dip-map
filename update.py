#!/usr/bin/env python3
"""Toronto Cold Dip Map: rebuild data/snapshot.json from the City of Toronto Open Data portal (CKAN API).

Run:  python3 update.py
No dependencies beyond the Python 3 standard library. The page also asks the same API for the newest
records when it loads, so this snapshot is a fallback and the source of the season summaries.

Data: City of Toronto Open Data, Open Government Licence – Toronto.
(c) 2026 DIVELUX Inc. Code under the MIT License.
"""
import json, math, re, statistics, sys, urllib.parse, urllib.request
from collections import defaultdict
from datetime import datetime, timezone

API = "https://ckan0.cf.opendata.inter.prod-toronto.ca/api/3/action/"
PORTAL = "https://open.toronto.ca/dataset/"
PKG = {
    "water": "toronto-beaches-water-quality",
    "obs": "toronto-beaches-observations",
    "swimsafe": "swimsafe",
    "programs": "registered-programs-and-drop-in-courses-offering",
    "places": "parks-and-recreation-facilities",
}


def call(action, **params):
    url = API + action + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "toronto-cold-dip-map/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        d = json.load(r)
    if not d.get("success"):
        sys.exit("API error: %s" % d.get("error"))
    return d["result"]


def records(resource_id, **params):
    out, offset = [], 0
    while True:
        res = call("datastore_search", resource_id=resource_id, limit=32000, offset=offset, **params)
        out += res["records"]
        offset += len(res["records"])
        if not res["records"] or offset >= res.get("total", 0):
            return out


def resource(pkg, name=None):
    """First datastore-active resource of a package (optionally by name)."""
    for r in pkg["resources"]:
        if str(r.get("datastore_active")).lower() == "true" and (name is None or r["name"] == name):
            return r["id"]
    sys.exit("no datastore resource in %s" % pkg["name"])


def point(geom):
    g = json.loads(geom) if isinstance(geom, str) else geom
    c = g["coordinates"]
    if g["type"] == "MultiPoint":
        c = c[0]
    return round(c[1], 6), round(c[0], 6)


def gmean(vals):
    return round(math.exp(sum(math.log(max(v, 1)) for v in vals) / len(vals)))


def nice_name(n):
    t = re.sub(r"(?<=\w)\b(And|Of|The)\b", lambda m: m.group(1).lower(), n.title().replace("'S ", "'s "))
    t = re.sub(r" (And|Of|The) ", lambda m: " " + m.group(1).lower() + " ", t)
    t = re.sub(r"\bMc([a-z])", lambda m: "Mc" + m.group(1).upper(), t)
    t = re.sub(r"^(Cw|Da) ", lambda m: ".".join(m.group(1).upper()) + ". ", t)  # initials: C.W. Jefferys, D.A. Morrison
    return t.replace("Ii", "II")


def addr_key(a):
    """House number + first word of the street name: '1081 1/2 PAPE AVE' and '1081 PAPE AVE' match."""
    m = re.match(r"\s*(\d+)\D*?\s+(?:\d/\d\s+)?([A-Z'.]+)", (a or "").upper())
    return (m.group(1), m.group(2).replace(".", "")) if m else None


GENERIC = {"COMMUNITY", "RECREATION", "CENTRE", "CENTER", "POOL", "PARK", "PUBLIC", "SCHOOL", "COLLEGIATE",
           "INSTITUTE", "SECONDARY", "HEALTH", "CLUB", "AND", "THE", "MAIN", "INDOOR"}


def words(name):
    return {w for w in re.findall(r"[A-Z]{4,}", (name or "").upper().replace("'", "")) if w not in GENERIC}


def metres(a, b):
    return math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def main():
    pkgs = {k: call("package_show", id=v) for k, v in PKG.items()}
    sources = {
        k: {
            "name": p["name"],
            "title": p["title"],
            "url": PORTAL + p["name"] + "/",
            "publisher": p.get("owner_division"),
            "last_refreshed": (p.get("last_refreshed") or "")[:10],
            "refresh_rate": p.get("refresh_rate"),
        }
        for k, p in pkgs.items()
    }
    res_water = resource(pkgs["water"])
    res_obs = resource(pkgs["obs"])
    res_swim = resource(pkgs["swimsafe"])
    res_fac = resource(pkgs["programs"], "Facilities")
    res_places = resource(pkgs["places"])

    # ---------- beaches: E. coli samples ----------
    water = records(res_water, fields="beachId,beachName,siteName,collectionDate,eColi,geometry")
    sites = defaultdict(dict)
    for r in water:
        if r["geometry"]:
            sites[r["beachName"]][r["siteName"]] = point(r["geometry"])
    season = max(r["collectionDate"][:4] for r in water if r["eColi"] is not None)
    day = defaultdict(lambda: defaultdict(list))
    for r in water:
        if r["eColi"] is not None and r["collectionDate"].startswith(season):
            day[r["beachName"]][r["collectionDate"]].append((r["siteName"], r["eColi"]))
    last_any = {}
    for r in water:
        b = r["beachName"]
        last_any[b] = max(last_any.get(b, ""), r["collectionDate"])

    # ---------- beaches: daily observations ----------
    obs = records(res_obs, fields="beachName,dataCollectionDate,airTemp,waterTemp,waveAction,waterClarity,waterFowl,rain,turbidity")
    latest_obs, month_temp = {}, defaultdict(lambda: defaultdict(list))
    for r in obs:
        b = r["beachName"]
        if b not in latest_obs or r["dataCollectionDate"] > latest_obs[b]["date"]:
            latest_obs[b] = {
                "date": r["dataCollectionDate"], "waterTemp": r["waterTemp"], "airTemp": r["airTemp"],
                "waveAction": r["waveAction"], "waterClarity": r["waterClarity"], "waterFowl": r["waterFowl"], "rain": r["rain"],
            }
        t = r["waterTemp"]
        if isinstance(t, (int, float)) and 0 <= t <= 35:
            month_temp[b][int(r["dataCollectionDate"][5:7])].append(t)
    obs_years = sorted({r["dataCollectionDate"][:4] for r in obs})

    beaches = []
    for b, s in sorted(sites.items()):
        pts = list(s.values())
        days = []
        for d in sorted(day[b]):
            v = day[b][d]
            days.append([d, gmean([x for _, x in v]), len(v), max(x for _, x in v)])
        latest = None
        if day[b]:
            d = max(day[b])
            latest = {"date": d, "sites": sorted(day[b][d])}
        mt = {m: {"median": round(statistics.median(v), 1), "n": len(v)} for m, v in sorted(month_temp[b].items()) if len(v) >= 20}
        beaches.append({
            "name": b,
            "lat": round(sum(p[0] for p in pts) / len(pts), 6),
            "lon": round(sum(p[1] for p in pts) / len(pts), 6),
            "sites": {k: list(v) for k, v in sorted(s.items())},
            "lastSampled": last_any.get(b),
            "latest": latest,
            "days": days,
            "obs": latest_obs.get(b),
            "waterTempByMonth": mt,
        })

    # ---------- City recreation centres with an indoor pool or a sauna ----------
    fac = records(res_fac)
    places = {str(r["LOCATIONID"]): r for r in records(res_places)}
    centres = {}
    for r in fac:
        kind = r["Facility Type (Display Name)"]
        if kind not in ("Indoor Pool", "Sauna"):
            continue
        p = places.get(str(r["Location ID"]))
        if not p or not p.get("geometry"):
            continue
        c = centres.setdefault(str(r["Location ID"]), {
            "id": str(r["Location ID"]),
            "name": nice_name(p["ASSET_NAME"]),
            "address": p["ADDRESS"],
            "url": p["URL"],
            "lat": point(p["geometry"])[0], "lon": point(p["geometry"])[1],
            "indoorPools": 0, "sauna": False, "inspections": [],
        })
        if kind == "Sauna":
            c["sauna"] = True
        else:
            c["indoorPools"] += 1

    # ---------- SwimSafe inspections, matched to those centres ----------
    # Match rule: same house number and street word, or a SwimSafe facility within 130 m that shares
    # a distinctive word with the centre's name (school pools run with a community centre).
    swim = records(res_swim, fields="estName,facilityName,address,type,insStatus,insDate,geometry")
    by_key = defaultdict(list)
    for c in centres.values():
        by_key[addr_key(c["address"])].append(c)
    last = {}
    for r in swim:
        if r["type"] not in ("Indoor Pool", "Spa Indoor"):
            continue
        hit = list(by_key.get(addr_key(r["address"]), []))
        if not hit and r["geometry"]:
            pt = point(r["geometry"])
            hit = [c for c in centres.values() if metres(pt, (c["lat"], c["lon"])) < 130
                   and words(c["name"]) & words(r["facilityName"])]
        for c in hit:
            k = (c["id"], r["estName"], r["type"])
            if k not in last or r["insDate"] > last[k]["date"]:
                last[k] = {"est": r["estName"], "type": r["type"], "status": r["insStatus"], "date": r["insDate"],
                           "facility": r["facilityName"], "address": r["address"]}
    for (cid, _, _), v in sorted(last.items()):
        centres[cid]["inspections"].append(v)
    for c in centres.values():
        c["inspections"].sort(key=lambda x: (x["type"], x["est"]))

    snap = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "api": API,
        "resources": {"water": res_water, "obs": res_obs, "swimsafe": res_swim},
        "sources": sources,
        "season": season,
        "obsYears": [obs_years[0], obs_years[-1]] if obs_years else None,
        "beaches": beaches,
        "centres": sorted(centres.values(), key=lambda c: c["name"]),
        "licence": "Contains information licensed under the Open Government Licence – Toronto.",
    }
    with open("data/snapshot.json", "w") as f:
        json.dump(snap, f, ensure_ascii=False, separators=(",", ":"))
    print("beaches", len(beaches), "season", season, "centres", len(centres),
          "with sauna", sum(c["sauna"] for c in centres.values()),
          "matched inspections", sum(1 for c in centres.values() if c["inspections"]))


if __name__ == "__main__":
    main()
