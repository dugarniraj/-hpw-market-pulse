# HPW Market Pulse

A static website that tracks valuation, earnings and breadth for:

- Nifty 50
- Nifty 500
- Nifty Midcap 150
- Nifty Smallcap 250

It updates automatically every trading day using GitHub Actions and is hosted for free on GitHub Pages.

## What it shows

| Section | Measures | Source |
|---|---|---|
| Valuation | P/E, P/B, dividend yield: now vs 1, 3, 5 and 10-year median, average, range and percentile | NSE daily index file (`ind_close_all_DDMMYYYY.csv`) |
| Earnings | Implied EPS (index ÷ P/E), year-on-year growth, 1/3/5/10-year CAGR vs price CAGR | Derived from the same file |
| Breadth | % of stocks above 200 DMA and 50 DMA; % in uptrend (higher high + higher low) and downtrend | NSE daily CM bhavcopy, split/bonus adjusted |
| Valuation meter | 0–100 score: average percentile of Nifty 50 P/E, P/B, bond yield ÷ earnings yield, and market cap to GDP | NSE index file, NSE market activity report (total market cap), FRED (10-year G-sec yield, nominal GDP) |
| Constituents | Every stock with its distance from 200 DMA, 50 DMA status and trend | Same |

## Tabs

- **Indices** – the valuation meter (with its weekly history since Nov 2015), P/E and P/B history, earnings and breadth for Nifty 50, Nifty 500, Midcap 150 and Smallcap 250.
- **Sectors** – P/E, P/B, dividend yield and returns of 18 Nifty sector indices, each against its own history.
- **Gold & silver** – money-supply fair value after DSP Mutual Fund's Netra method, plus the gold-to-silver ratio.
- **Ratio charts** – Nifty 500 ÷ gold, ACWI ÷ Nifty 500, Nifty 500 ÷ Nifty 50, S&P 500 ÷ Nifty 500, all in rupees.
- **Macro** – RBI policy rates, yield curve, 10-year yield, rupee, GDP growth and forex reserves.

The data-notes table at the bottom of every page says where each series starts and why.

## How it works

```
NSE public files ──> scripts/fetch_*.py ──> data/*.csv ──> scripts/build_site_data.py ──> site/data/*.json ──> site/ (GitHub Pages)
```

- `scripts/fetch_indices.py` – daily index close, P/E, P/B and dividend yield since 2014, appended incrementally.
- `scripts/fetch_stocks.py` – constituent lists plus about 460 trading days of high/low/close for every constituent. Data is stored in monthly files, and stocks newly added to an index are backfilled automatically.
- `scripts/fetch_macro.py` – total market capitalisation (weekly since Nov 2015), 10-year G-sec yield and quarterly nominal GDP.
- `scripts/fetch_global.py` – gold, silver, MSCI ACWI, S&P 500 and USD/INR daily closes (Yahoo Finance), US and euro-area M2, EUR/USD, forex reserves and real GDP (FRED, ECB), and current policy rates, T-bill and G-sec yields from the RBI website. Repo-rate changes before the RBI scrape began are in `data/repo_history.csv`.
- `scripts/build_site_data.py` – computes every statistic and writes the JSON the page reads.
- `.github/workflows/update.yml` – runs all three at 19:10 and 21:40 IST on weekdays, commits the data and deploys the site.

Only the Python standard library is used, so there are no dependencies to install.

## Run locally

```bash
python3 scripts/fetch_indices.py
python3 scripts/fetch_stocks.py
python3 scripts/build_site_data.py
cd site && python3 -m http.server 8000   # open http://localhost:8000
```

## Publish on GitHub

1. Create a new repository on GitHub and push this folder to it.
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. **Actions → Update data and deploy → Run workflow** to publish the first time. After that it runs on its own every weekday.

## Adding an index

Add an entry to `config.json` with the index name exactly as NSE writes it in `ind_close_all_*.csv`, and the constituent list file name from `nsearchives.nseindia.com/content/indices/`. The next run backfills its history.

## Methodology notes

- From 1 April 2021 NSE calculates index P/E on consolidated earnings instead of standalone. Windows and growth figures that cross this date are marked with `*`. Year-on-year EPS growth is left blank where the comparison spans the change.
- Breadth uses the current constituent list for the whole history, which introduces survivorship bias.
- Split and bonus adjustment: on an ex-date, NSE's "previous close" is already adjusted. Where it differs from the actual previous close by more than 2%, earlier prices are scaled by that ratio.

## Data licensing

NSE's website terms allow personal, non-commercial or educational use of downloaded content. Commercial use of NSE data needs a licence from NSE Data & Analytics. Confirm the position with NSE before using this site commercially.
