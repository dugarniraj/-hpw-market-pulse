"""Download NSE's daily index-close file (ind_close_all_DDMMYYYY.csv) and keep
close, P/E, P/B and dividend yield for the configured indices in data/indices.csv.

Incremental: only dates after the last stored date are fetched. If an index is
added to config.json, the whole history is fetched again for it.
"""
import csv
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

from common import CONFIG, DATA, http_get, to_float, today_ist, weekdays

OUT = DATA / "indices.csv"
FIELDS = ["date", "index", "close", "pe", "pb", "dy"]
URL = "https://nsearchives.nseindia.com/content/indices/ind_close_all_{d:%d%m%Y}.csv"


def load():
    rows = {}
    if OUT.exists():
        with OUT.open() as f:
            for r in csv.DictReader(f):
                rows[(r["date"], r["index"])] = r
    return rows


def fetch_day(d, wanted):
    blob = http_get(URL.format(d=d))
    if not blob:
        return d, []
    text = blob.decode("utf-8", "replace")
    if not text.startswith("Index Name"):
        return d, []
    out, seen = [], set()
    for r in csv.DictReader(text.splitlines()):
        name = (r.get("Index Name") or "").strip()
        key = name.lower()
        if key not in wanted or key in seen:
            continue
        seen.add(key)
        close = to_float(r.get("Closing Index Value"))
        if close is None:
            continue
        out.append({
            "date": d.isoformat(),
            "index": wanted[key],
            "close": close,
            "pe": to_float(r.get("P/E")),
            "pb": to_float(r.get("P/B")),
            "dy": to_float(r.get("Div Yield")),
        })
    return d, out


def main():
    wanted = {i["nse_name"].lower(): i["id"] for i in CONFIG["indices"]}
    rows = load()
    have_ids = {k[1] for k in rows}
    start = date.fromisoformat(CONFIG["history_start"])
    if rows and set(wanted.values()) <= have_ids:
        start = date.fromisoformat(max(k[0] for k in rows)) + timedelta(days=1)
    end = today_ist()
    days = list(weekdays(start, end))
    print(f"fetching {len(days)} weekdays {start}..{end}", flush=True)
    added = 0
    with ThreadPoolExecutor(max_workers=4) as ex:
        for i, (d, recs) in enumerate(ex.map(lambda d: fetch_day(d, wanted), days)):
            for r in recs:
                rows[(r["date"], r["index"])] = r
                added += 1
            if i % 250 == 0:
                print(f"  {d} ({i}/{len(days)})", flush=True)
    with OUT.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for k in sorted(rows):
            w.writerow({x: ("" if rows[k][x] is None else rows[k][x]) for x in FIELDS})
    print(f"added {added} rows; total {len(rows)}")


if __name__ == "__main__":
    sys.exit(main())
