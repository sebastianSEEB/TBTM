# Minutt

A free charting site that keeps its own minute-by-minute price history in this repo.

- `collector/` fetches prices every minute while Oslo or New York is open
- `collector/europe.py` goes round about 4,300 EU and EEA stocks in turn (`collector/universe.csv`)
- the `data` branch holds the prices, with one commit per day
- the `data-europe` branch holds the European stocks, newest ten days of minute bars only
- `docs/` is the website, plain HTML and JavaScript with no build step

## Start it

1. The site reads prices from the repo named in `docs/config.js`. Change it there if you copy this to another **public** repo.
2. **Actions** tab: run *Collect prices* and *Collect all of Europe* once with *Run workflow*. After that they start by themselves on weekdays.
3. **Settings, Pages**: choose *Deploy from a branch*, then `main` and `/docs`.

The site is then at `https://<user>.github.io/TBTM/`.

## Add or remove symbols

Edit `collector/symbols.json`, using Yahoo Finance symbols (`EQNR.OL`, `AAPL`, `BTC-USD`). The list shows on the site after the next run starts.

To poll a European stock every minute, add it to `symbols.json` and delete its line in `universe.csv`.

## All of Europe

One Yahoo request returns every minute bar of the day, so each stock is asked for in turn instead of every minute. Every minute is still stored, but a price on the page is only as new as that stock's last turn. Batches of 50 run about six seconds apart plus download time, and slow down when Yahoo says so.

The list comes from FinanceDatabase (MIT licence) with one home listing per share. Romania is almost missing, and the Bulgarian, Croatian, Slovenian, Slovak, Cypriot, Maltese and Luxembourg exchanges are not covered. Rebuild it with `tools/build_universe.py`. Symbols that return nothing three times are skipped for a month.

## Correlation panel

Beside the chart, each ticked indicator is compared with the stock's own 5-bar moves: the last five and the next five. It uses rank correlation over every bar loaded. "Could be luck" means the link is smaller than two standard errors, counting overlapping moves only once. Averages, VWAP and Bollinger bands are measured as the price's distance to them, because the lines themselves follow the price by construction.

## Combine indicators

Under Indicators, *Combine* takes the rules you tick, a from and to date, and whether all, most or any must agree. It shows the return against just holding, and draws both under the chart. It trades at the open after a signal and uses the cost set in the lab. Forum and insider rules need an Oslo stock on 1D.

## Paper trading

The Paper tab trades with pretend money in NOK. Orders fill at the first stored price after they are placed, never at an older one. Shorts cost 3% a year to hold, and there is no borrowing: longs and shorts together cannot exceed the account's value. If a bar touches both stop loss and take profit, the loss is assumed. Dividends and share splits are not handled.

Robots trade one stock on 5m, 15m, 1h or 1D bars. They run in the browser and replay every missed bar at the next visit, so the result is the same as if the page had been open. Minute data limits how far back that goes: about five days for the main list on 5m to 1h bars before gaps are filled from the 5m and 1h files, and ten days for other European stocks. Visit weekly, or use 1D.

The account lives in the browser's local storage. Use the backup file to move it.

## Strategy lab

Tick rules or make your own, then test every combination on the open chart. Each combination is tried with all rules agreeing and, from three rules up, with a majority agreeing. Trades happen at the open after the signal, long or in cash, with a cost each way. Combinations are ranked on the first 70% of the history and checked on the last 30%. Trust the unseen column, not the learned one. Up to 18 rules at once.

### Insider and forum signals

At every start `collector/signals.py` reads the public `nordnet-scraper` repo and stores daily totals for its Oslo stocks: insider buys and sales, and the number and mood of forum posts by users with three stars. No names or post texts are copied. They show on daily charts under Indicators, and as rules in the lab.

Stars count as they were when the post was logged, which began on 17 November 2026. Older posts are left out, because today's stars reward users whose stocks have already gone up. The forum rule unlocks at about 165 trading days of history.

## Run it on your own computer instead

    pip install -r collector/requirements.txt
    python collector/collect.py
    python collector/europe.py

Same result, pushed from your machine. Disable the workflow in the Actions tab first so the two do not compete.

## Good to know

- **Speed.** Prices are stored every minute, and the page looks for new ones every 75 seconds. Yahoo can lag the exchange, about 15 minutes for Oslo.
- **Gaps.** GitHub starts scheduled jobs late at times. Every start-up downloads the last five days of minute bars again and fills whatever was missed.
- **How far back.** Minute bars go back five days at first and build up from there. The first run also loads a month of 5-minute bars, a year of hourly bars and ten years of daily bars.
- **Idle repos.** GitHub switches off schedules in public repos after 60 days without activity. If prices stop, re-enable the workflow in the Actions tab.
- **Terms.** `yfinance` is an unofficial client and Yahoo's data is meant for personal use. A public repo republishes it, so keep this a personal project or change the provider in `collector/source.py`. GitHub also limits using Actions as a general-purpose server; running the collector on your own computer avoids that.
- **Drawings, alerts and settings** are saved in your browser only. Alerts fire while the page is open.

Charts use TradingView Lightweight Charts™, Copyright © TradingView, Inc., Apache License 2.0. Its logo is switched off on the chart, so the credit and the link in the footer must stay. The SK mark in `docs/sk.svg` is drawn from Pirata One (SIL Open Font License).

Tests: `python -m unittest tests/test_collector.py` `node tests/test_lab.js`, `node tests/test_relate.js` and `node tests/test_paper.js`
