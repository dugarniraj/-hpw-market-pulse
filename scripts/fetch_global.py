"""Global prices, money supply and RBI data.

data/global.csv        daily closes since Dec 2014: gold & silver (COMEX front-month futures, USD/oz),
                       MSCI ACWI (iShares ACWI ETF, USD), S&P 500, USD/INR.  Source: Yahoo Finance chart data.
data/us_m2.csv         US M2 money stock, USD bn, monthly.  Source: FRED M2SL.
data/euro_m2.csv       Euro-area M2, EUR mn, monthly.  Source: ECB Data Portal (BSI.M.U2.Y.V.M20.X.1.U2.2300.Z01.E).
data/eurusd.csv        USD per EUR, daily.  Source: FRED DEXUSEU.
data/fx_reserves.csv   India total reserves excluding gold, USD mn, monthly.  Source: IMF via FRED TRESEGINM052N.
data/real_gdp_quarterly.csv  India real GDP by quarter, Rs mn.  Source: IMF via FRED NGDPRNSAXDCINQ.
data/rbi_latest.json   today's rates from the RBI website home page (policy rates, reserve ratios,
                       reference exchange rates, G-sec and T-bill yields).
data/rbi_rates.csv     policy-rate history; a row is added whenever the RBI page shows a change.
"""
import csv
import html
import json
import re
import sys
from datetime import datetime, timezone

from common import DATA, http_get, today_ist

YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/{sym}?period1=1417392000&period2={now}&interval=1d"
SYMBOLS = {"gold": "GC=F", "silver": "SI=F", "acwi": "ACWI", "spx": "^GSPC", "usdinr": "INR=X"}
FRED = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}"
ECB_M2 = ("https://data-api.ecb.europa.eu/service/data/BSI/M.U2.Y.V.M20.X.1.U2.2300.Z01.E"
          "?format=csvdata&startPeriod=2010-01")


def write_csv(path, header, rows):
    with path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def fetch_yahoo():
    path = DATA / "global.csv"
    old = {}
    if path.exists():
        with path.open() as f:
            for r in csv.DictReader(f):
                old[(r["date"], r["symbol"])] = r["close"]
    now = int(datetime.now(timezone.utc).timestamp())
    new = dict(old)
    for key, sym in SYMBOLS.items():
        blob = http_get(YAHOO.format(sym=sym.replace("^", "%5E").replace("=", "%3D"), now=now), timeout=40)
        try:
            res = json.loads(blob)["chart"]["result"][0]
            ts, closes = res["timestamp"], res["indicators"]["quote"][0]["close"]
        except Exception:
            print(f"yahoo {sym}: failed, keeping existing data")
            continue
        n = 0
        for t, c in zip(ts, closes):
            if c is None:
                continue
            d = datetime.fromtimestamp(t, timezone.utc).date().isoformat()
            new[(d, key)] = round(c, 4)
            n += 1
        print(f"yahoo {sym}: {n} closes")
    write_csv(path, ["date", "symbol", "close"], [(d, s, new[(d, s)]) for d, s in sorted(new)])


def fetch_fred(sid, name, col):
    blob = http_get(FRED.format(sid=sid), retries=2, timeout=30)
    rows = []
    if blob:
        for r in csv.DictReader(blob.decode("utf-8", "replace").splitlines()):
            v = (r.get(sid) or "").strip()
            if v and v != ".":
                rows.append((r["observation_date"], v))
    if len(rows) < 12:
        print(f"FRED {sid}: failed, keeping existing file")
        return
    write_csv(DATA / name, ["date", col], rows)
    print(f"FRED {sid}: {len(rows)} rows, last {rows[-1]}")


def fetch_ecb_m2():
    blob = http_get(ECB_M2, timeout=60)
    rows = []
    if blob:
        for r in csv.DictReader(blob.decode("utf-8", "replace").splitlines()):
            if r.get("TIME_PERIOD") and r.get("OBS_VALUE"):
                rows.append((r["TIME_PERIOD"] + "-01", r["OBS_VALUE"]))
    if len(rows) < 12:
        print("ECB M2: failed, keeping existing file")
        return
    write_csv(DATA / "euro_m2.csv", ["date", "m2_eur_mn"], sorted(rows))
    print(f"ECB M2: {len(rows)} rows, last {rows[-1]}")


RBI_FIELDS = {
    "repo": "Policy Repo Rate", "sdf": "Standing Deposit Facility Rate", "msf": "Marginal Standing Facility Rate",
    "bank_rate": "Bank Rate", "reverse_repo": "Fixed Reverse Repo Rate", "crr": "CRR", "slr": "SLR",
}


def fetch_rbi():
    blob = http_get("https://www.rbi.org.in/", timeout=40)
    if not blob:
        print("RBI: failed")
        return
    t = blob.decode("utf-8", "replace")
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", t, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", "|", t))
    t = re.sub(r"\s+", " ", t)
    t = re.sub(r"(\|\s*)+", "|", t)

    def num(label):
        m = re.search(r"\|" + re.escape(label) + r"\s*\|:\s*([\d.]+)", t)
        return float(m.group(1)) if m else None

    out = {"fetched": today_ist().isoformat(), "rates": {k: num(v) for k, v in RBI_FIELDS.items()}}
    out["fx"] = {k: num(f"INR / {k}") for k in ("1 USD", "1 EUR", "1 GBP", "100 JPY", "1 AED")}
    out["gsec"] = [{"name": m.group(1), "year": int(m.group(2)), "yield": float(m.group(3))}
                   for m in re.finditer(r"\|([\d.]+% GS (\d{4}))\s*\|:\s*([\d.]+)%", t)]
    out["tbills"] = [{"days": int(m.group(1)), "yield": float(m.group(2))}
                     for m in re.finditer(r"\|(\d+) day T-bills\s*\|:\s*([\d.]+)%", t)]
    m = re.search(r"Government Securities Market.*?as on \|([A-Za-z]+ \d{1,2}, \d{4})", t)
    out["gsec_asof"] = m.group(1) if m else None
    m = re.search(r"\(As at [^)]*?of ([A-Za-z]+ \d{1,2}, \d{4})\)", t)
    out["fx_asof"] = m.group(1) if m else None
    m = re.search(r"Base Rate\s*\|:\s*([^|]+)\|MCLR \(Overnight\)\s*\|:\s*([^|]+)\|Savings Deposit Rate\s*\|:\s*([^|]+)\|"
                  r"Term Deposit Rate > 1 Year\s*\|:\s*([^|]+)\|", t)
    if m:
        out["lending"] = {"base_rate": m.group(1).strip(), "mclr_overnight": m.group(2).strip(),
                          "savings": m.group(3).strip(), "term_deposit_1y_plus": m.group(4).strip()}
    if not out["rates"]["repo"]:
        print("RBI: page layout changed, rates not found; keeping existing data")
        return
    (DATA / "rbi_latest.json").write_text(json.dumps(out, indent=1))

    # policy-rate history: add a row when anything changes
    path = DATA / "rbi_rates.csv"
    cols = ["date"] + list(RBI_FIELDS)
    rows = list(csv.DictReader(path.open())) if path.exists() else []
    cur = {k: ("" if v is None else f"{v:g}") for k, v in out["rates"].items()}
    if not rows or any(rows[-1].get(k, "") != cur[k] for k in RBI_FIELDS if cur[k]):
        rows.append({"date": out["fetched"], **cur})
        with path.open("w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=cols)
            w.writeheader()
            w.writerows(rows)
    print("RBI:", out["rates"], "gsec", len(out["gsec"]))


def main():
    fetch_yahoo()
    fetch_fred("M2SL", "us_m2.csv", "m2_usd_bn")
    fetch_fred("DEXUSEU", "eurusd.csv", "usd_per_eur")
    fetch_fred("TRESEGINM052N", "fx_reserves.csv", "usd_mn")
    fetch_fred("NGDPRNSAXDCINQ", "real_gdp_quarterly.csv", "gdp_mn")
    fetch_ecb_m2()
    fetch_rbi()


if __name__ == "__main__":
    sys.exit(main())
