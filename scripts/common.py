"""Shared helpers: config, polite HTTP downloads from NSE's public archive."""
import io
import json
import time
import urllib.error
import urllib.request
import zipfile
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SITE_DATA = ROOT / "site" / "data"

CONFIG = json.loads((ROOT / "config.json").read_text())

UA = "Mozilla/5.0 (compatible; hpw-market-pulse/1.0)"


def http_get(url, retries=3, timeout=40):
    """Return bytes, or None if the file does not exist (holiday / not yet published)."""
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return None
            time.sleep(2 * (attempt + 1))
        except Exception:
            time.sleep(2 * (attempt + 1))
    return None


def unzip_first(blob):
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        return z.read(z.namelist()[0]).decode("utf-8", "replace")


def weekdays(start, end, weekends=True):
    """Calendar days to try. Weekends are included because NSE holds occasional special
    sessions (Budget day, Muhurat trading); a missing file just means no session."""
    d = start
    while d <= end:
        if weekends or d.weekday() < 5:
            yield d
        d += timedelta(days=1)


def today_ist():
    from datetime import datetime, timezone
    return (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).date()


def to_float(s):
    s = (s or "").strip()
    if s in ("", "-", "NA"):
        return None
    try:
        return float(s)
    except ValueError:
        return None
