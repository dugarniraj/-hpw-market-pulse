"""Turn data/*.csv into the JSON the website reads (site/data/market.json, site/data/stocks.json).

Valuation  : P/E, P/B, dividend yield statistics over 1/3/5/10 years, weekly chart series.
Earnings   : implied index EPS = close / P/E  ->  YoY growth and multi-year CAGR.
Breadth    : % of constituents above 200 / 50 DMA, % in an uptrend (higher high + higher low),
             % in a downtrend (lower high + lower low), from split/bonus-adjusted prices.
"""
import csv
import json
import math
from bisect import bisect_left
from collections import defaultdict
from datetime import date, timedelta
from statistics import mean, median, pstdev

from common import CONFIG, DATA, SITE_DATA, to_float

WINDOWS = {"1y": 1, "3y": 3, "5y": 5, "10y": 10}
# From 1 Apr 2021 NSE moved index P/E from standalone to consolidated earnings.
# Comparisons across this date are not like-for-like.
PE_BASIS_CHANGE = "2021-03-31"  # first trading day on the consolidated basis
SPLICE = {}  # index id -> {"pe": factor, "pb": factor} applied to standalone-era values


def r2(x, n=2):
    return None if x is None or (isinstance(x, float) and math.isnan(x)) else round(x, n)


# ----------------------------------------------------------------------------- valuation
def load_indices():
    by = defaultdict(list)
    with (DATA / "indices.csv").open() as f:
        for r in csv.DictReader(f):
            by[r["index"]].append({"date": r["date"], "close": to_float(r["close"]),
                                   "pe": to_float(r["pe"]), "pb": to_float(r["pb"]),
                                   "dy": to_float(r["dy"])})
    cfg = {i["id"]: i for i in CONFIG["indices"]}
    cfg.update({i["id"]: {**i, "pe_reliable_from": i.get("pe_reliable_from", PE_BASIS_CHANGE)}
                for i in CONFIG.get("sectors", [])})
    SPLICE.clear()
    for idx, v in by.items():
        v.sort(key=lambda r: r["date"])
        # Restate standalone-era P/E and P/B on the consolidated basis NSE uses since 31 Mar 2021,
        # using the jump in (ratio / index level) between the last standalone and first consolidated day.
        k = next((i for i, r in enumerate(v) if r["date"] >= PE_BASIS_CHANGE), None)
        if k:
            a, b = v[k - 1], v[k]
            for key in ("pe", "pb"):
                if a[key] and b[key]:
                    f = (b[key] / b["close"]) / (a[key] / a["close"])
                    SPLICE.setdefault(idx, {})[key] = round(f, 3)
                    for r in v[:k]:
                        if r[key] is not None:
                            r[key] = round(r[key] * f, 2)
        # P/E series where the standalone-era figures cannot be restated with one factor
        # (loss-making constituents): drop them rather than show misleading history
        start = cfg.get(idx, {}).get("pe_reliable_from")
        if start:
            for r in v:
                if r["date"] < start:
                    r["pe"] = None
        # one-day glitches: a value far from both neighbours that agree with each other
        for key in ("pe", "pb", "dy"):
            pts = [r for r in v if r[key] is not None]
            for a, b, c in zip(pts, pts[1:], pts[2:]):
                x, y, z = a[key], b[key], c[key]
                if None not in (x, y, z) and x and z and abs(x / z - 1) < 0.1 and min(abs(y / x - 1), abs(y / z - 1)) > 0.25:
                    b[key] = None
    return by


def years_back(d, n):
    d = date.fromisoformat(d)
    try:
        return d.replace(year=d.year - n).isoformat()
    except ValueError:  # 29 Feb
        return (d - timedelta(days=365 * n)).isoformat()


def value_on_or_before(rows, dates, target, key):
    i = bisect_left(dates, target)
    # nearest trading day on/before target (allow 10 days slack)
    for j in (i, i - 1, i - 2, i - 3, i - 4, i - 5):
        if 0 <= j < len(rows) and rows[j]["date"] <= target and rows[j].get(key) is not None:
            if (date.fromisoformat(target) - date.fromisoformat(rows[j]["date"])).days <= 10:
                return rows[j]
    return None


def window_stats(rows, key, cur, last_date, years):
    start = years_back(last_date, years)
    vals = [r[key] for r in rows if r["date"] > start and r.get(key) is not None]
    if len(vals) < 50 or cur is None:
        return None
    first = next(r["date"] for r in rows if r["date"] > start and r.get(key) is not None)
    if (date.fromisoformat(last_date) - date.fromisoformat(first)).days < 365 * years - 30:
        return None  # not enough history for this window
    sd = pstdev(vals)
    below = sum(1 for v in vals if v < cur)
    return {"mean": r2(mean(vals)), "median": r2(median(vals)), "min": r2(min(vals)),
            "max": r2(max(vals)), "sd": r2(sd), "z": r2((cur - mean(vals)) / sd if sd else 0),
            "percentile": round(100 * below / len(vals)),
            "spans_basis_change": False}


def weekly(rows):
    """Last trading day of each ISO week."""
    out = {}
    for r in rows:
        y, w, _ = date.fromisoformat(r["date"]).isocalendar()
        out[(y, w)] = r
    return [out[k] for k in sorted(out)]


def build_index(rows):
    dates = [r["date"] for r in rows]
    last = rows[-1]
    for r in rows:
        r["eps"] = r["close"] / r["pe"] if r.get("pe") else None

    # EPS growth (YoY), on the weekly grid; null when the comparison crosses the P/E basis change
    wk = weekly(rows)
    eps_yoy = []
    for r in wk:
        prev = value_on_or_before(rows, dates, years_back(r["date"], 1), "eps")
        g = None
        if prev and r["eps"] and prev["eps"]:
            g = 100 * (r["eps"] / prev["eps"] - 1)
        eps_yoy.append(r2(g, 1))

    cagr = {}
    for k, n in WINDOWS.items():
        prev = value_on_or_before(rows, dates, years_back(last["date"], n), "eps")
        if prev and last.get("eps") and prev["eps"]:
            cagr[k] = {"value": r2(100 * ((last["eps"] / prev["eps"]) ** (1 / n) - 1), 1),
                       "spans_basis_change": False}
        else:
            cagr[k] = None

    price_cagr = {}
    for k, n in WINDOWS.items():
        prev = value_on_or_before(rows, dates, years_back(last["date"], n), "close")
        price_cagr[k] = r2(100 * ((last["close"] / prev["close"]) ** (1 / n) - 1), 1) if prev else None

    return {
        "latest": {"date": last["date"], "close": last["close"], "pe": last["pe"], "pb": last["pb"],
                   "dy": last["dy"], "eps": r2(last["eps"])},
        "stats": {key: {k: window_stats(rows, key, last[key], last["date"], n) for k, n in WINDOWS.items()}
                  for key in ("pe", "pb", "dy")},
        "eps_cagr": cagr,
        "price_cagr": price_cagr,
        "weekly": {
            "date": [r["date"] for r in wk],
            "close": [r2(r["close"]) for r in wk],
            "pe": [r["pe"] for r in wk],
            "pb": [r["pb"] for r in wk],
            "dy": [r["dy"] for r in wk],
            "eps": [r2(r["eps"]) for r in wk],
            "eps_yoy": eps_yoy,
        },
    }


# ----------------------------------------------------------------------------- breadth
def load_stocks():
    by = defaultdict(list)
    for p in sorted((DATA / "stocks").glob("*.csv")):
        with p.open() as f:
            for r in csv.DictReader(f):
                c, h, l, pc = (to_float(r[k]) for k in ("close", "high", "low", "prev_close"))
                if c:
                    by[r["symbol"]].append([r["date"], h or c, l or c, c, pc])
    for v in by.values():
        v.sort()
    return by


# Price ratios produced by common splits and bonus issues (new price / old price).
SPLIT_RATIOS = sorted({a / b for b in range(2, 11) for a in range(1, b)} | {1 / 20, 1 / 25, 1 / 50})


def corporate_action_factor(ratio):
    """NSE's bhavcopy is not adjusted for splits, bonuses or demergers, so detect them
    from the overnight gap. Index stocks almost never fall 28%+ in a day otherwise; a
    smaller fall counts only when it matches a bonus ratio (3:4, 4:5, 5:6) almost exactly."""
    snap = min(SPLIT_RATIOS, key=lambda r: abs(r - ratio))
    if ratio < 0.72:
        return snap if abs(snap - ratio) / snap < 0.04 else ratio  # demergers: use the gap
    if ratio < 0.86 and abs(snap - ratio) / snap < 0.006 and snap in (3 / 4, 4 / 5, 5 / 6):
        return snap
    return None


def adjust(series):
    """Back-adjust high/low/close so moving averages are not distorted by splits/bonuses."""
    factors = [1.0] * len(series)
    f = 1.0
    events = []
    for i in range(len(series) - 1, 0, -1):
        factors[i] = f
        c, prev_close = series[i][3], series[i - 1][3]
        if c and prev_close:
            k = corporate_action_factor(c / prev_close)
            if k:
                f *= k
                events.append((series[i][0], round(k, 4)))
    factors[0] = f
    return [(d, h * k, l * k, c * k) for (d, h, l, c, _), k in zip(series, factors)], events


def stock_signals(series, cfg):
    """Per-date flags for one stock: above long DMA, above short DMA, uptrend, downtrend."""
    L, S, W = cfg["dma_long"], cfg["dma_short"], cfg["swing_window"]
    closes = [x[3] for x in series]
    out = {}
    csum = [0.0]
    for c in closes:
        csum.append(csum[-1] + c)
    for i, (d, h, l, c) in enumerate(series):
        sig = {}
        if i + 1 >= L:
            sig["dma_long"] = (csum[i + 1] - csum[i + 1 - L]) / L
            sig["above_long"] = c > sig["dma_long"]
        if i + 1 >= S:
            sig["above_short"] = c > (csum[i + 1] - csum[i + 1 - S]) / S
        if i + 1 >= 2 * W:
            rec, prv = series[i + 1 - W:i + 1], series[i + 1 - 2 * W:i + 1 - W]
            rh, rl = max(x[1] for x in rec), min(x[2] for x in rec)
            ph, pl = max(x[1] for x in prv), min(x[2] for x in prv)
            sig["up"] = rh > ph and rl > pl
            sig["down"] = rh < ph and rl < pl
        out[d] = sig
    return out


def build_breadth(consts, cfg):
    stocks = load_stocks()
    if not stocks:
        return {}, {}
    signals, latest_px = {}, {}
    for s, ser in stocks.items():
        adj, _ = adjust(ser)
        signals[s] = stock_signals(adj, cfg)
        latest_px[s] = adj[-1]
    all_dates = sorted({d for ser in stocks.values() for d, *_ in ser})
    first_full = all_dates[min(len(all_dates) - 1, cfg["dma_long"] - 1)]
    out, tables = {}, {}
    for idx in CONFIG["indices"]:
        members = [c["symbol"] for c in consts.get(idx["id"], [])]
        series = {"date": [], "above_long": [], "above_short": [], "up": [], "down": [], "n": []}
        for d in all_dates:
            if d < first_full:
                continue
            vals = defaultdict(list)
            for s in members:
                sig = signals.get(s, {}).get(d)
                if not sig:
                    continue
                for k in ("above_long", "above_short", "up", "down"):
                    if k in sig:
                        vals[k].append(sig[k])
            n = len(vals["above_long"])
            if n < 0.6 * len(members):
                continue
            series["date"].append(d)
            series["n"].append(n)
            for k in ("above_long", "above_short", "up", "down"):
                v = vals[k]
                series[k].append(r2(100 * sum(v) / len(v), 1) if v else None)
        latest = {k: (series[k][-1] if series["date"] else None) for k in series}
        latest["members"] = len(members)
        out[idx["id"]] = {"latest": latest, "series": series}

        rows = []
        for c in consts.get(idx["id"], []):
            s = c["symbol"]
            ser = signals.get(s)
            if not ser:
                rows.append({"symbol": s, "name": c["name"], "industry": c["industry"]})
                continue
            d_last = max(ser)
            sig = ser[d_last]
            close = latest_px[s][3]
            rows.append({
                "symbol": s, "name": c["name"], "industry": c["industry"], "close": r2(close),
                "vs_dma_long": r2(100 * (close / sig["dma_long"] - 1), 1) if "dma_long" in sig else None,
                "above_short": sig.get("above_short"),
                "trend": "up" if sig.get("up") else "down" if sig.get("down") else "sideways" if "up" in sig else None,
            })
        tables[idx["id"]] = rows
    return out, tables


# ----------------------------------------------------------------------------- valuation meter
METER_INDEX = "nifty50"
ZONES = [(20, "Very cheap"), (40, "Cheap"), (60, "Fair"), (80, "Expensive"), (101, "Very expensive")]


def read_csv(name):
    p = DATA / name
    if not p.exists():
        return []
    with p.open() as f:
        return list(csv.DictReader(f))


def pct_rank(values, v):
    below = sum(1 for x in values if x < v)
    equal = sum(1 for x in values if x == v)
    return 100 * (below + 0.5 * equal) / len(values)


def rnd(v):
    return None if v is None else round(v)


def build_meter(idx_rows, iid=METER_INDEX, iname="Nifty 50", pe_from=None):
    """Equal-weighted average of four percentiles (each vs its own monthly history since Nov 2015):
    Nifty 50 P/E (spliced across the 2021 basis change), Nifty 50 P/B,
    bond-equity earnings yield ratio (10y G-sec yield / Nifty earnings yield), market cap to GDP.
    0 = cheapest month in the sample, 100 = most expensive."""
    rows = idx_rows.get(iid) or []
    mcap = [(r["date"], float(r["mcap_cr"])) for r in read_csv("mcap.csv")]
    ylds = {r["date"][:7]: float(r["yield"]) for r in read_csv("gsec_yield.csv")}
    gdp = [(r["date"], float(r["gdp_mn"])) for r in read_csv("gdp_quarterly.csv")]
    if not rows or not mcap or not ylds or len(gdp) < 4:
        return None
    dates = [r["date"] for r in rows]

    splice = SPLICE.get(iid, {}).get("pe", 1)

    def gdp_ttm(d):
        """Sum of the last four quarters published by date d (results ~2 months after quarter end)."""
        dd = date.fromisoformat(d)
        avail = []
        for q, v in gdp:
            qs = date.fromisoformat(q)
            q_end = date(qs.year + (qs.month + 2 > 12), (qs.month + 2 - 1) % 12 + 1, 28)
            if q_end + timedelta(days=62) <= dd:
                avail.append(v)
        return sum(avail[-4:]) if len(avail) >= 4 else None, len(avail)

    def yld(d):
        k = sorted(m for m in ylds if m <= d[:7])
        return (ylds[k[-1]], k[-1]) if k else (None, None)

    pts = []
    for d, mc in mcap:
        r = value_on_or_before(rows, dates, d, "pb")
        if not r:
            continue
        pe = r.get("pe") if not pe_from or d >= pe_from else None
        y, ym = yld(d)
        g, _ = gdp_ttm(d)
        if not (y and g and r["pb"]):
            continue
        pts.append({"date": d, "pe": pe, "pb": r["pb"], "beer": y / (100 / pe) if pe else None, "yield": y,
                    "yield_month": ym, "mcap_gdp": 100 * (mc * 1e7) / (g * 1e6)})
    if len(pts) < 24:
        return None
    keys = ["pe", "pb", "beer", "mcap_gdp"]
    hist = {k: [p[k] for p in pts if p[k] is not None] for k in keys}
    for p in pts:
        have = [k for k in keys if p[k] is not None]
        for k in keys:
            p[k + "_pct"] = pct_rank(hist[k], p[k]) if p[k] is not None else None
        p["score"] = sum(p[k + "_pct"] for k in have) / len(have)
    last = pts[-1]
    zone = next(z for lim, z in ZONES if last["score"] < lim)
    names = {"pe": (f"{iname} P/E", "×", 1), "pb": (f"{iname} P/B", "×", 2),
             "beer": ("Bond yield ÷ earnings yield", "×", 2), "mcap_gdp": ("Market cap to GDP (all NSE stocks)", "%", 0)}
    full_from = next((p["date"] for p in pts if all(p[k] is not None for k in keys)), None)
    comps = []
    for k in keys:
        n, unit, dp = names[k]
        comps.append({"id": k, "name": n, "unit": unit, "value": r2(last[k], dp), "pct": round(last[k + "_pct"]),
                      "median": r2(median(hist[k]), dp), "min": r2(min(hist[k]), dp), "max": r2(max(hist[k]), dp),
                      "from": next(p["date"] for p in pts if p[k] is not None)})
    def pick(lo, hi, fn, label):
        cand = [p for p in pts if lo <= p["date"] <= hi]
        if not cand:
            return None
        p = fn(cand, key=lambda p: p["score"])
        return {"date": p["date"], "score": int(p["score"] + 0.5), "label": label,
                **{k: rnd(p[k + "_pct"]) for k in keys}}
    key_points = [x for x in (
        pick("2018-01-01", "2018-12-31", max, "2018 high"),
        pick("2020-02-01", "2020-06-30", min, "COVID low"),
        pick("2021-01-01", "2021-12-31", max, "2021 high"),
        pick("2022-01-01", "2022-12-31", min, "2022 low"),
        pick("2024-09-01", "2024-10-15", max, "Sep 2024 peak"),
        pick("2025-01-01", "2025-06-30", min, "Early 2025 low"),
    ) if x]
    key_points.append({"date": last["date"], "score": int(last["score"] + 0.5), "label": "Now",
                       **{k: rnd(last[k + "_pct"]) for k in keys}})
    return {
        "key_points": key_points,
        "date": last["date"], "score": int(last["score"] + 0.5), "zone": zone,
        "zones": [[lim if lim <= 100 else 100, z] for lim, z in ZONES],
        "components": comps, "splice": r2(splice, 3), "yield": last["yield"], "yield_month": last["yield_month"],
        "from": pts[0]["date"], "full_from": full_from, "index": iid, "index_name": iname, "months": len(pts),
        "series": {"date": [p["date"] for p in pts], "score": [r2(p["score"], 1) for p in pts],
                   **{k: [r2(p[k], 3) if p[k] is not None else None for p in pts] for k in keys},
                   **{k + "_pct": [rnd(p[k + "_pct"]) for p in pts] for k in keys}},
    }


# ----------------------------------------------------------------------------- shared helpers
def series_csv(name, col, scale=1.0):
    return [(r["date"], float(r[col]) * scale) for r in read_csv(name) if r.get(col) not in (None, "", ".")]


def global_prices():
    by = defaultdict(dict)
    for r in read_csv("global.csv"):
        by[r["symbol"]][r["date"]] = float(r["close"])
    return by


def asof(d_sorted, vals, d):
    """Value on or before date d from parallel sorted lists."""
    i = bisect_left(d_sorted, d)
    if i < len(d_sorted) and d_sorted[i] == d:
        return vals[i]
    return vals[i - 1] if i else None


def returns(rows, last):
    out = {}
    dates = [r["date"] for r in rows]
    for k, months in (("1m", 1), ("3m", 3), ("6m", 6), ("1y", 12), ("3y", 36), ("5y", 60)):
        d = date.fromisoformat(last["date"])
        y, m = d.year, d.month - months
        while m <= 0:
            y, m = y - 1, m + 12
        target = date(y, m, min(d.day, 28)).isoformat()
        prev = value_on_or_before(rows, dates, target, "close")
        if not prev or prev["date"] < rows[0]["date"]:
            out[k] = None
            continue
        yrs = months / 12
        g = last["close"] / prev["close"]
        out[k] = r2(100 * (g ** (1 / yrs) - 1 if yrs > 1 else g - 1), 1)
    return out


# ----------------------------------------------------------------------------- sectors
def build_sectors(idx_rows):
    out = []
    for sec in CONFIG.get("sectors", []):
        rows = idx_rows.get(sec["id"])
        if not rows:
            continue
        last = rows[-1]
        pe_rows = [r for r in rows if r["pe"] is not None]
        pe_all = [r["pe"] for r in pe_rows]
        stats_pe = None
        if pe_all and last["pe"]:
            stats_pe = {"median": r2(median(pe_all)), "min": r2(min(pe_all)), "max": r2(max(pe_all)),
                        "percentile": round(pct_rank(pe_all, last["pe"])), "from": pe_rows[0]["date"]}
        pb = {k: window_stats(rows, "pb", last["pb"], last["date"], n) for k, n in (("5y", 5), ("10y", 10))}
        wk = weekly(rows)
        out.append({
            "id": sec["id"], "name": sec["name"], "from": rows[0]["date"],
            "latest": {"date": last["date"], "close": last["close"], "pe": last["pe"], "pb": last["pb"], "dy": last["dy"]},
            "pe_stats": stats_pe, "pb_stats": pb, "returns": returns(rows, last),
            "weekly": {"date": [r["date"] for r in wk], "close": [r2(r["close"]) for r in wk],
                       "pe": [r["pe"] for r in wk], "pb": [r["pb"] for r in wk]},
        })
    return out


# ----------------------------------------------------------------------------- gold & silver
GOLD_STOCK_T = 220765          # above-ground gold stock, tonnes, as used in DSP Netra (June 2026 edition)
GOLD_STOCK_DATE = "2026-06-01"
GOLD_ADDED_T_PER_YEAR = 3000   # approximate net additions from mining (World Gold Council estimates)
OZ_PER_TONNE = 32150.7466
GSR_ASSUMED = 60
EURO_SHARE = 0.5


def build_metals():
    g = global_prices()
    gold, silver = g.get("gold", {}), g.get("silver", {})
    us_m2 = dict(series_csv("us_m2.csv", "m2_usd_bn"))
    eu_m2 = dict(series_csv("euro_m2.csv", "m2_eur_mn"))
    eurusd = series_csv("eurusd.csv", "usd_per_eur")
    if not gold or not silver or not us_m2:
        return None
    ed, ev = [d for d, _ in eurusd], [v for _, v in eurusd]
    months = sorted(m for m in us_m2 if m >= "2015-01-01")

    def stock_oz(d):
        yrs = (date.fromisoformat(d) - date.fromisoformat(GOLD_STOCK_DATE)).days / 365.25
        return (GOLD_STOCK_T + GOLD_ADDED_T_PER_YEAR * yrs) * OZ_PER_TONNE

    def fair(m):
        oz = stock_oz(m)
        fx = asof(ed, ev, m[:8] + "28")
        us = us_m2[m] * 1e9 / oz
        eu = (eu_m2.get(m, 0) / 1e3 * (fx or 0) * EURO_SHARE) * 1e9 / oz if m in eu_m2 and fx else None
        return us, (us + eu) if eu is not None else None

    gd, gv = sorted(gold), None
    sd = sorted(silver)
    gvals, svals = [gold[d] for d in gd], [silver[d] for d in sd]
    series = {"date": [], "gold": [], "fair_us": [], "fair": [], "silver": [], "s_low": [], "s_high": []}
    for m in months:
        us, full = fair(m)
        if full is None:
            continue
        end = m[:8] + "28"
        series["date"].append(m)
        series["gold"].append(r2(asof(gd, gvals, end), 1))
        series["silver"].append(r2(asof(sd, svals, end), 2))
        series["fair_us"].append(r2(us, 0))
        series["fair"].append(r2(full, 0))
        series["s_low"].append(r2(us / GSR_ASSUMED, 2))
        series["s_high"].append(r2(full / GSR_ASSUMED, 2))
    last_m = series["date"][-1]
    us, full = series["fair_us"][-1], series["fair"][-1]
    gp, sp = gvals[-1], svals[-1]
    # gold/silver ratio: weekly
    gsr = {}
    for d in gd:
        if d in silver and silver[d]:
            y, w, _ = date.fromisoformat(d).isocalendar()
            gsr[(y, w)] = (d, gold[d] / silver[d])
    gsr_s = [gsr[k] for k in sorted(gsr)]
    gsr_vals = [v for _, v in gsr_s]
    return {
        "date": gd[-1], "m2_month": last_m,
        "gold": {"price": r2(gp, 1), "fair_us": us, "fair": full, "premium": r2(100 * (gp / full - 1), 1),
                 "stock_t": round(GOLD_STOCK_T + GOLD_ADDED_T_PER_YEAR * (date.fromisoformat(last_m) - date.fromisoformat(GOLD_STOCK_DATE)).days / 365.25)},
        "silver": {"price": r2(sp, 2), "low": r2(us / GSR_ASSUMED, 2), "high": r2(full / GSR_ASSUMED, 2),
                   "mid": r2((us + full) / 2 / GSR_ASSUMED, 2),
                   "premium": r2(100 * (sp / ((us + full) / 2 / GSR_ASSUMED) - 1), 1)},
        "gsr": {"now": r2(gp / sp, 1), "median": r2(median(gsr_vals), 1), "min": r2(min(gsr_vals), 1),
                "max": r2(max(gsr_vals), 1), "percentile": round(pct_rank(gsr_vals, gp / sp)), "from": gsr_s[0][0],
                "date": [d for d, _ in gsr_s], "value": [r2(v, 2) for _, v in gsr_s]},
        "params": {"stock_t": GOLD_STOCK_T, "stock_date": GOLD_STOCK_DATE, "added_t": GOLD_ADDED_T_PER_YEAR,
                   "gsr": GSR_ASSUMED, "euro_share": EURO_SHARE},
        "series": series,
    }


# ----------------------------------------------------------------------------- ratio charts
def build_ratios(idx_rows):
    g = global_prices()
    n500 = {r["date"]: r["close"] for r in idx_rows.get("nifty500", [])}
    n50 = {r["date"]: r["close"] for r in idx_rows.get("nifty50", [])}
    fx = g.get("usdinr", {})
    fxd, fxv = sorted(fx), [fx[d] for d in sorted(fx)]
    def last_on(sym, d):
        s = g.get(sym, {})
        ks = sorted(s)
        return asof(ks, [s[k] for k in ks], d)
    cache = {sym: (sorted(g.get(sym, {})), [g[sym][k] for k in sorted(g.get(sym, {}))]) for sym in ("gold", "acwi", "spx")}
    wk = {}
    for d in sorted(n500):
        y, w, _ = date.fromisoformat(d).isocalendar()
        wk[(y, w)] = d
    out = {"date": [], "n500_gold": [], "acwi_n500": [], "n500_n50": [], "spx_n500": []}
    for k in sorted(wk):
        d = wk[k]
        usd = asof(fxd, fxv, d)
        gold = asof(*cache["gold"], d)
        acwi = asof(*cache["acwi"], d)
        spx = asof(*cache["spx"], d)
        if not (usd and gold and acwi and spx and d in n50):
            continue
        out["date"].append(d)
        out["n500_gold"].append(n500[d] / (gold * usd))
        out["acwi_n500"].append(acwi * usd / n500[d])
        out["n500_n50"].append(n500[d] / n50[d])
        out["spx_n500"].append(spx * usd / n500[d])
    for k in list(out):
        if k != "date" and out[k]:
            base = out[k][0]
            out[k] = [r2(100 * v / base, 2) for v in out[k]]
    return out


# ----------------------------------------------------------------------------- macro
def yoy(series, lag):
    out = []
    for i in range(lag, len(series)):
        d, v = series[i]
        out.append((d, r2(100 * (v / series[i - lag][1] - 1), 1)))
    return out


def build_macro():
    latest = json.loads((DATA / "rbi_latest.json").read_text()) if (DATA / "rbi_latest.json").exists() else None
    repo = [(r["date"], float(r["repo"])) for r in read_csv("repo_history.csv")]
    for r in read_csv("rbi_rates.csv"):   # live readings from the RBI site extend the seeded history
        if r.get("repo") and (not repo or float(r["repo"]) != repo[-1][1]):
            repo.append((r["date"], float(r["repo"])))
    g = global_prices()
    fx = g.get("usdinr", {})
    fxw = {}
    for d in sorted(fx):
        y, w, _ = date.fromisoformat(d).isocalendar()
        fxw[(y, w)] = (d, fx[d])
    gdp_real = series_csv("real_gdp_quarterly.csv", "gdp_mn")
    gdp_nom = series_csv("gdp_quarterly.csv", "gdp_mn")
    res = [(d, v / 1e3) for d, v in series_csv("fx_reserves.csv", "usd_mn") if d >= "2010-01-01"]
    y10 = [(d, v) for d, v in series_csv("gsec_yield.csv", "yield")]
    return {
        "latest": latest,
        "repo": {"date": [d for d, _ in repo], "value": [v for _, v in repo]},
        "gsec10": {"date": [d for d, _ in y10], "value": [r2(v, 2) for _, v in y10]},
        "usdinr": {"date": [fxw[k][0] for k in sorted(fxw)], "value": [r2(fxw[k][1], 2) for k in sorted(fxw)]},
        "gdp_real_yoy": dict(zip(("date", "value"), map(list, zip(*[(d, v) for d, v in yoy(gdp_real, 4) if d >= "2012"])))),
        "gdp_nom_yoy": dict(zip(("date", "value"), map(list, zip(*[(d, v) for d, v in yoy(gdp_nom, 4) if d >= "2012"])))),
        "reserves": {"date": [d for d, _ in res], "value": [r2(v, 1) for _, v in res]},
    }


# ----------------------------------------------------------------------------- data coverage
def coverage(idx_rows):
    def first(name, col="date"):
        rs = read_csv(name)
        return rs[0][col] if rs else None
    def last(name, col="date"):
        rs = read_csv(name)
        return rs[-1][col] if rs else None
    g = global_prices()
    stock_dates = sorted({p.stem for p in (DATA / "stocks").glob("*.csv")})
    return [
        {"what": "Index level, P/E, P/B, dividend yield", "from": min(r[0]["date"] for r in idx_rows.values()),
         "why": "Earliest daily index file NSE publishes in its public archive (9 Nov 2015). Midcap 150 and Smallcap 250 start Apr 2016, some sector indices Jan or Jul 2016."},
        {"what": "P/E of Nifty Midcap 150, Smallcap 250 and sector indices", "from": PE_BASIS_CHANGE,
         "why": "Before 31 Mar 2021 NSE used standalone earnings; loss-making subsidiaries made those P/Es swing wildly (into the thousands for Smallcap 250), so they cannot be restated with one factor."},
        {"what": "Nifty 50 and Nifty 500 P/E and P/B before 31 Mar 2021", "from": min(r[0]["date"] for r in idx_rows.values()),
         "why": "Restated to the consolidated basis by multiplying by the jump on the switch day (P/E × %s for Nifty 50, P/B × %s)." % (SPLICE.get("nifty50", {}).get("pe"), SPLICE.get("nifty50", {}).get("pb"))},
        {"what": "Stock prices for breadth", "from": (stock_dates[0] + "-01") if stock_dates else None,
         "why": "A rolling ~460 trading days is kept: enough for a 200-day average plus a year of breadth history."},
        {"what": "Breadth history", "from": None,
         "why": "Starts once 200 trading days of prices exist, so about one year of history is shown."},
        {"what": "Total market capitalisation", "from": first("mcap.csv"), "why": "NSE market activity report, weekly; archive starts Nov 2015."},
        {"what": "10-year G-sec yield", "from": first("gsec_yield.csv"), "to": last("gsec_yield.csv"),
         "why": "OECD monthly average via FRED; published about a month after month-end."},
        {"what": "Nominal and real GDP", "from": first("gdp_quarterly.csv"), "to": last("gdp_quarterly.csv"),
         "why": "IMF quarterly series via FRED; a quarter counts once about two months after it ends."},
        {"what": "US M2 / Euro-area M2", "from": first("us_m2.csv"), "to": last("us_m2.csv"), "why": "FRED (M2SL) and ECB; monthly."},
        {"what": "Gold, silver, ACWI, S&P 500, USD/INR prices", "from": min((min(v) for v in g.values() if v), default=None),
         "why": "Yahoo Finance daily closes. Gold and silver are COMEX front-month futures; ACWI is the iShares MSCI ACWI ETF."},
        {"what": "Repo rate history", "from": first("repo_history.csv"),
         "why": "Entered from RBI monetary policy statements; the current value is read every day from the RBI website."},
    ]


# ----------------------------------------------------------------------------- main
def main():
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    idx_rows = load_indices()
    consts = json.loads((DATA / "constituents.json").read_text()) if (DATA / "constituents.json").exists() else {}
    breadth, tables = build_breadth(consts, CONFIG["breadth"])
    market = {"site_name": CONFIG["site_name"], "pe_basis_change": PE_BASIS_CHANGE,
              "breadth_config": CONFIG["breadth"], "indices": []}
    for idx in CONFIG["indices"]:
        rows = idx_rows.get(idx["id"])
        if not rows:
            continue
        entry = {"id": idx["id"], "name": idx["name"], "pe_from": idx.get("pe_reliable_from"),
                 **build_index(rows)}
        entry["breadth"] = breadth.get(idx["id"])
        market["indices"].append(entry)
    market["meters"] = {i["id"]: build_meter(idx_rows, i["id"], i["name"], i.get("pe_reliable_from"))
                        for i in CONFIG["indices"]}
    market["meter"] = market["meters"].get(METER_INDEX)
    market["as_of"] = max(i["latest"]["date"] for i in market["indices"])
    market["splice"] = SPLICE
    market["coverage"] = coverage(idx_rows)
    (SITE_DATA / "market.json").write_text(json.dumps(market, separators=(",", ":")))
    for name, fn in (("sectors", lambda: build_sectors(idx_rows)), ("metals", build_metals),
                     ("ratios", lambda: build_ratios(idx_rows)), ("macro", build_macro)):
        (SITE_DATA / f"{name}.json").write_text(json.dumps(fn(), separators=(",", ":")))
    (SITE_DATA / "stocks.json").write_text(json.dumps(tables, separators=(",", ":")))
    print("wrote market.json as of", market["as_of"])


if __name__ == "__main__":
    main()
