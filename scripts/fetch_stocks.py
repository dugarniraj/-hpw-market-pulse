"""Daily stock prices for index constituents, from NSE's public CM bhavcopy.

* Constituent lists come from NSE's index list CSVs (saved to data/constituents.json).
* Prices are kept for the union of constituents in monthly files data/stocks/YYYY-MM.csv
  (small daily diffs, so git history stays light).
* Only a rolling window (~stock_history_days trading days) is kept.
* When a stock joins an index (semi-annual rebalance), its history is backfilled.
"""
import csv
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

from common import CONFIG, DATA, http_get, today_ist, unzip_first, weekdays

STOCK_DIR = DATA / "stocks"
CONST_FILE = DATA / "constituents.json"
LIST_URL = "https://nsearchives.nseindia.com/content/indices/{f}"
BHAV_URL = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"
FIELDS = ["date", "symbol", "high", "low", "close", "prev_close"]
SERIES = {"EQ", "BE", "BZ"}


def update_constituents():
    old = json.loads(CONST_FILE.read_text()) if CONST_FILE.exists() else {}
    out = {}
    for idx in CONFIG["indices"]:
        blob = http_get(LIST_URL.format(f=idx["constituents"]))
        syms = []
        if blob:
            for r in csv.DictReader(blob.decode("utf-8", "replace").splitlines()):
                s = (r.get("Symbol") or "").strip()
                if s:
                    syms.append({"symbol": s, "name": (r.get("Company Name") or "").strip(),
                                 "industry": (r.get("Industry") or "").strip()})
        if len(syms) < 10 and idx["id"] in old:  # download failed: keep previous list
            syms = old[idx["id"]]
        out[idx["id"]] = syms
    CONST_FILE.write_text(json.dumps(out, indent=1))
    return out


def fetch_day(d, universe):
    blob = http_get(BHAV_URL.format(d=d))
    if not blob:
        return d, None
    try:
        text = unzip_first(blob)
    except Exception:
        return d, None
    recs = {}
    for r in csv.DictReader(text.splitlines()):
        if r.get("FinInstrmTp") != "STK" or r.get("SctySrs") not in SERIES:
            continue
        s = r.get("TckrSymb")
        if s not in universe or s in recs:
            continue
        recs[s] = {"date": d.isoformat(), "symbol": s, "high": r["HghPric"], "low": r["LwPric"],
                   "close": r["ClsPric"], "prev_close": r["PrvsClsgPric"]}
    return d, list(recs.values())


def load_all():
    rows = {}
    for p in sorted(STOCK_DIR.glob("*.csv")):
        with p.open() as f:
            for r in csv.DictReader(f):
                rows[(r["date"], r["symbol"])] = r
    return rows


def save_all(rows, keep_from):
    by_month = {}
    for (d, s), r in rows.items():
        if d >= keep_from:
            by_month.setdefault(d[:7], []).append(r)
    for p in STOCK_DIR.glob("*.csv"):
        if p.stem not in by_month:
            p.unlink()
    for m, rs in by_month.items():
        rs.sort(key=lambda r: (r["date"], r["symbol"]))
        path = STOCK_DIR / f"{m}.csv"
        with path.open("w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=FIELDS)
            w.writeheader()
            w.writerows(rs)


def fetch(dates, universe, rows, label):
    print(f"{label}: {len(dates)} weekdays for {len(universe)} symbols", flush=True)
    got = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        for i, (d, recs) in enumerate(ex.map(lambda d: fetch_day(d, universe), dates)):
            if recs:
                got += 1
                for r in recs:
                    rows[(r["date"], r["symbol"])] = r
            if i and i % 100 == 0:
                print(f"  {d} ({i}/{len(dates)})", flush=True)
    print(f"  {got} trading days found", flush=True)


def main():
    STOCK_DIR.mkdir(parents=True, exist_ok=True)
    consts = update_constituents()
    universe = {c["symbol"] for lst in consts.values() for c in lst}
    end = today_ist()
    # ~ trading days -> calendar days (252 trading days per 365 calendar days) + margin
    window_days = int(CONFIG["breadth"]["stock_history_days"] * 365 / 248) + 10
    start = end - timedelta(days=window_days)
    keep_from = start.isoformat()

    rows = load_all()
    stored_dates = sorted({d for d, _ in rows})
    if not stored_dates:
        fetch(list(weekdays(start, end)), universe, rows, "backfill")
    else:
        # 1) symbols that joined an index and have no early history -> backfill them
        early = [d for d in stored_dates if d >= keep_from][:5]
        have_early = {s for (d, s) in rows if d in early}
        missing = universe - have_early
        if missing:
            fetch(list(weekdays(start, date.fromisoformat(stored_dates[-1]))), missing, rows,
                  f"backfill new constituents {sorted(missing)[:10]}...")
        # 2) new days
        nxt = date.fromisoformat(stored_dates[-1]) + timedelta(days=1)
        fetch(list(weekdays(nxt, end)), universe, rows, "update")
    save_all(rows, keep_from)
    print("dates stored:", len({d for d, _ in rows if d >= keep_from}))


if __name__ == "__main__":
    sys.exit(main())
