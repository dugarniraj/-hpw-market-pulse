"""Inputs for the valuation meter that are not in the index file.

* data/mcap.csv          total market capitalisation of NSE-listed companies (Rs crore),
                         month-end since Nov 2015 plus the latest trading day. Source: NSE
                         daily market activity report (MAddmmyy.csv).
* data/gsec_yield.csv    India 10-year government bond yield, monthly average (%).
                         Source: OECD via FRED, series INDIRLTLT01STM.
* data/gdp_quarterly.csv India nominal GDP by quarter (Rs million).
                         Source: IMF via FRED, series NGDPNSAXDCINQ.
"""
import csv
import sys
from datetime import date, timedelta

from common import DATA, http_get, today_ist

MA_URL = "https://nsearchives.nseindia.com/archives/equities/mkt/MA{d:%d%m%y}.csv"
FRED_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}"
MCAP = DATA / "mcap.csv"
START = date(2015, 11, 1)


def fetch_fred(sid, path, col):
    blob = http_get(FRED_URL.format(sid=sid), retries=5, timeout=90)
    if not blob:
        print(f"FRED {sid}: download failed, keeping existing file")
        return
    rows = []
    for r in csv.DictReader(blob.decode("utf-8", "replace").splitlines()):
        v = (r.get(sid) or "").strip()
        d = r.get("observation_date") or r.get("DATE")
        if d and v and v != ".":
            rows.append({"date": d, col: v})
    if len(rows) < 20:
        print(f"FRED {sid}: unexpected content, keeping existing file")
        return
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["date", col])
        w.writeheader()
        w.writerows(rows)
    print(f"FRED {sid}: {len(rows)} rows, last {rows[-1]}")


def mcap_on(d):
    blob = http_get(MA_URL.format(d=d))
    if not blob:
        return None
    for line in blob.decode("utf-8", "replace").splitlines():
        if "Total Market Capitalisation" in line:
            try:
                return float(line.split(",")[-1].strip())
            except ValueError:
                return None
    return None


def last_session(end, floor):
    """Latest date on/before `end` (not before `floor`) with a market activity report."""
    d = end
    while d >= floor:
        v = mcap_on(d)
        if v:
            return d, v
        d -= timedelta(days=1)
    return None, None


def month_end(y, m):
    nxt = date(y + (m == 12), m % 12 + 1, 1)
    return nxt - timedelta(days=1)


def update_mcap():
    rows = {}
    if MCAP.exists():
        with MCAP.open() as f:
            rows = {r["date"]: r["mcap_cr"] for r in csv.DictReader(f)}
    have_months = {d[:7] for d in rows}
    today = today_ist()
    y, m = START.year, START.month
    while (y, m) < (today.year, today.month):
        key = f"{y}-{m:02d}"
        if key not in have_months:
            d, v = last_session(month_end(y, m), date(y, m, 1))
            if d:
                rows[d.isoformat()] = v
                print("mcap", d, v)
        y, m = (y + (m == 12), m % 12 + 1)
    # current month: keep only the latest trading day
    cur = f"{today.year}-{today.month:02d}"
    rows = {d: v for d, v in rows.items() if d[:7] != cur}
    d, v = last_session(today, today - timedelta(days=10))
    if d:
        if d.isoformat()[:7] != cur:   # early in the month: latest session is last month's end
            rows = {k: x for k, x in rows.items() if k[:7] != d.isoformat()[:7]}
        rows[d.isoformat()] = v
    with MCAP.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["date", "mcap_cr"])
        for k in sorted(rows):
            w.writerow([k, rows[k]])
    print(f"mcap rows: {len(rows)}, latest {max(rows)}")


def main():
    fetch_fred("INDIRLTLT01STM", DATA / "gsec_yield.csv", "yield")
    fetch_fred("NGDPNSAXDCINQ", DATA / "gdp_quarterly.csv", "gdp_mn")
    update_mcap()


if __name__ == "__main__":
    sys.exit(main())
