# MarketLens

A personal pre-market workspace for chart practice. Choose a market and preparation date, inspect seven reference levels, then write what you expect to see and what would change your mind. The journal and playbook support manual review. There are no trade signals, broker calls or orders.

## Open the preview

Open [frontend/index.html](frontend/index.html) in a modern desktop browser from a local checkout. For consistent browser storage, start a static server from the repository root with Python 3.

```sh
python -m http.server 8080 --bind 127.0.0.1 --directory frontend
```

Visit [localhost:8080](http://localhost:8080). No package installation, API keys or AWS account are needed.

- **Level map** — select a reference to see its formula and earlier visits. Zoom or expand the candles, toggle the EMA, and copy or export the levels.
- **Write my plan** — state your view, evidence, invalidation and current feeling.
- **Pause & check** — compare a change in the chart with your written conditions.
- **Journal** — review the plan and add a reflection. Editing replaces the plan for that market and date. Export JSON before clearing browser storage. There is no server sync or import.

## Calculate levels with your own prices

The web preview has historical and simulated inputs. The separate command below runs the same calculation on six prices you provide. Use one instrument, one unit, the previous completed session and the previous completed week. The program does not check the source, date or trading calendar. It prints CSV to the terminal without changing the preview.

Use Node.js 22 or later. Arguments are day high, day low, day close, week high, week low and week close. For example, these are the inputs for the NIFTY replay on 21 December 2026.

```sh
node tools/levels.cjs 25819.60 25543.30 25728.55 26050.20 25455.90 25728.55
```

The output includes the previous high, low and close, weekly pivot, central pivot range, R1 and S1. The CPR row reports the daily pivot and both edges. The example should show a daily pivot of 25,697.15 and weekly pivot of 25,744.88.

## Tests

```sh
node --test tests/levels.test.cjs
```

The tests exercise the shared calculation, input validation, visit counting, all 30 market/date views, and the separation between daily closes and intraday prints. No network connection is required.

## Data and limits

- NIFTY 50 draws from the MarketLens replay archive. Daily records come from saved NSE daily files and Yahoo Finance. Minute data comes from [Technovus](https://github.com/technovusin/nifty50-historical-data) under the [included license](frontend/market-data-license.txt). The interface uses the [Inter font](frontend/font-license.txt).
- Bank NIFTY, gold, crude oil and Bitcoin use generated example candles on a shared clock. Their sessions and values are illustrative. No quotes are live.
- Each preparation view excludes the selected day and all later days. The weekly reference excludes the entire selected week. Chart bar times are start times in IST. The daily closing record may differ from the last intraday print.
- The visit counter checks five prior sessions against each current reference. A new visit requires a new day or two entire 15-minute candles away from the level or band. A visit says nothing by itself about rejection or future direction.
- Keep the archive private. Review data rights before public distribution. Keep credentials, personal journal entries and broker data outside version control.

## Development scope

The browser frontend is plain HTML, CSS and JavaScript. The level calculations live in [frontend/levels.js](frontend/levels.js), separate from chart rendering and sample generation. Before connecting real feeds, define the venue, session boundaries, holiday rules, settlement source and any futures contract rolls for each market. An automated snapshot should show its source and timestamp and flag missing or stale input.
