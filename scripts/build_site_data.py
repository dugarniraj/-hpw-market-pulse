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
    for idx, v in by.items():
        v.sort(key=lambda r: r["date"])
        # P/E history that NSE itself flags as distorted (loss-makers in standalone era)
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
                if abs(x / z - 1) < 0.1 and min(abs(y / x - 1), abs(y / z - 1)) > 0.25:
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
            "spans_basis_change": key == "pe" and start < PE_BASIS_CHANGE}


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
            crosses = prev["date"] < PE_BASIS_CHANGE <= r["date"]
            g = None if crosses else 100 * (r["eps"] / prev["eps"] - 1)
        eps_yoy.append(r2(g, 1))

    cagr = {}
    for k, n in WINDOWS.items():
        prev = value_on_or_before(rows, dates, years_back(last["date"], n), "eps")
        if prev and last.get("eps") and prev["eps"]:
            cagr[k] = {"value": r2(100 * ((last["eps"] / prev["eps"]) ** (1 / n) - 1), 1),
                       "spans_basis_change": prev["date"] < PE_BASIS_CHANGE}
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


def build_meter(idx_rows):
    """Equal-weighted average of four percentiles (each vs its own monthly history since Nov 2015):
    Nifty 50 P/E (spliced across the 2021 basis change), Nifty 50 P/B,
    bond-equity earnings yield ratio (10y G-sec yield / Nifty earnings yield), market cap to GDP.
    0 = cheapest month in the sample, 100 = most expensive."""
    rows = idx_rows.get(METER_INDEX) or []
    mcap = [(r["date"], float(r["mcap_cr"])) for r in read_csv("mcap.csv")]
    ylds = {r["date"][:7]: float(r["yield"]) for r in read_csv("gsec_yield.csv")}
    gdp = [(r["date"], float(r["gdp_mn"])) for r in read_csv("gdp_quarterly.csv")]
    if not rows or not mcap or not ylds or len(gdp) < 4:
        return None
    dates = [r["date"] for r in rows]

    # splice factor: P/E per unit of index level, consolidated vs standalone, at the switch
    i = bisect_left(dates, PE_BASIS_CHANGE)
    a, b = rows[i - 1], rows[i]
    splice = (b["pe"] / b["close"]) / (a["pe"] / a["close"])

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
        r = value_on_or_before(rows, dates, d, "pe")
        if not r:
            continue
        pe = r["pe"] * (splice if r["date"] < PE_BASIS_CHANGE else 1)
        y, ym = yld(d)
        g, _ = gdp_ttm(d)
        if not (y and g and r["pb"]):
            continue
        pts.append({"date": d, "pe": pe, "pb": r["pb"], "beer": y / (100 / pe), "yield": y, "yield_month": ym,
                    "mcap_gdp": 100 * (mc * 1e7) / (g * 1e6)})
    if len(pts) < 24:
        return None
    keys = ["pe", "pb", "beer", "mcap_gdp"]
    hist = {k: [p[k] for p in pts] for k in keys}
    for p in pts:
        for k in keys:
            p[k + "_pct"] = pct_rank(hist[k], p[k])
        p["score"] = sum(p[k + "_pct"] for k in keys) / 4
    last = pts[-1]
    zone = next(z for lim, z in ZONES if last["score"] < lim)
    names = {"pe": ("Nifty 50 P/E", "×", 1), "pb": ("Nifty 50 P/B", "×", 2),
             "beer": ("Bond yield ÷ earnings yield", "×", 2), "mcap_gdp": ("Market cap to GDP", "%", 0)}
    comps = []
    for k in keys:
        n, unit, dp = names[k]
        comps.append({"id": k, "name": n, "unit": unit, "value": r2(last[k], dp), "pct": round(last[k + "_pct"]),
                      "median": r2(median(hist[k]), dp), "min": r2(min(hist[k]), dp), "max": r2(max(hist[k]), dp)})
    return {
        "date": last["date"], "score": round(last["score"]), "zone": zone,
        "zones": [[lim if lim <= 100 else 100, z] for lim, z in ZONES],
        "components": comps, "splice": r2(splice, 3), "yield": last["yield"], "yield_month": last["yield_month"],
        "from": pts[0]["date"], "months": len(pts),
        "series": {"date": [p["date"] for p in pts], "score": [r2(p["score"], 1) for p in pts],
                   **{k: [r2(p[k], 3) for p in pts] for k in keys}},
    }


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
    market["meter"] = build_meter(idx_rows)
    market["as_of"] = max(i["latest"]["date"] for i in market["indices"])
    (SITE_DATA / "market.json").write_text(json.dumps(market, separators=(",", ":")))
    (SITE_DATA / "stocks.json").write_text(json.dumps(tables, separators=(",", ":")))
    print("wrote market.json as of", market["as_of"])


if __name__ == "__main__":
    main()
