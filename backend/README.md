# MarketLens backend (Step 2: data foundation for NIFTY 50, Bank NIFTY and Sensex)

C# on .NET 10 with PostgreSQL. The browser preview in `frontend/` is unchanged. This adds the data layer behind it.

## What exists

| Part | Purpose |
|---|---|
| `src/MarketLens.Core` | Level calculation (a port of `frontend/levels.js`), weekly-bar derivation from final daily records, candle validation, parsers for Technovus minute files and NSE's index close file. No database or network code. |
| `src/MarketLens.Data` | Postgres tables through EF Core, the importer, the daily store, the NSE downloader. |
| `src/MarketLens.AngelOne` | Angel One SmartAPI client: login (TOTP), historical candles, quotes, chunked history fetch with retries and failed-range reporting. No database code. |
| `src/MarketLens.Cli` | `migrate`, `import-technovus`, `sync-technovus`, `fetch-nse`, `levels`. |
| `tests/MarketLens.Tests` | 50 tests. The three Postgres tests run only when `MARKETLENS_TEST_DB` is set and are skipped otherwise. |

## Rules the code enforces

- Levels use only FINAL daily records from `NSE_IND_CLOSE`. The official NSE close is stored, not the last one-minute print (they differed by 8.85 points on 21 Dec 2026 and by 79.55 points on 18 Dec).
- Every row carries a source. Rows from one source never overwrite another, and an existing row is never changed.
- Bad candles are rejected and reported (invalid OHLC, zero price, outside 09:15 to 15:29 IST, duplicate time, epoch that does not match the IST text). A session without all 375 minutes is flagged incomplete. Nothing is repaired or invented.
- Times are stored as UTC instants. IST appears only when displaying.
- NSE returning 404 means "no file" (holiday or not yet published). Any other problem is a failure, never an empty day.
- If history is missing, `levels` stops with a clear message and uses no substitute.

## Try it

```sh
cp .env.example .env            # then edit the password
docker compose up -d db
export MARKETLENS_DB="Host=localhost;Port=5432;Database=marketlens;Username=marketlens;Password=<your password>"
cd backend
dotnet run --project src/MarketLens.Cli -- migrate
dotnet run --project src/MarketLens.Cli -- sync-technovus NIFTY50 2017-01 2026-12     # also BANKNIFTY, SENSEX
dotnet run --project src/MarketLens.Cli -- fetch-nse 2017-04-03 2026-12-21            # NIFTY50 and BANKNIFTY
dotnet run --project src/MarketLens.Cli -- levels BANKNIFTY 2026-12-22
dotnet test
```

`sync-technovus` downloads from the public archive, keeps an untouched copy of every file under `data/raw/technovus/<INSTRUMENT>/` (change with `MARKETLENS_RAW_DIR`), validates and imports it. Running it again changes nothing.

## The public archive (verified from each repo's README and file list)

| Index | 1-minute data starts | Layout |
|---|---|---|
| NIFTY 50 | 3 Apr 2017 | one file per year through 2025, monthly from 2026 |
| BANK NIFTY | 4 Aug 2021 | same |
| SENSEX | 2 Jan 2023 | same |

Files through 2025 have no Volume column, so volume is stored as null for those years. Timestamps are IST wall-clock time; the epoch column is cross-checked against them on every row.

## What the full import found (local test database, 21 Dec 2026)

| Index | Candles | Sessions | First day |
|---|---:|---:|---|
| NIFTY 50 | 899,232 | 2,402 | 2017-04-03 |
| BANK NIFTY | 495,006 | 1,331 | 2021-08-04 |
| SENSEX | 367,003 | 982 | 2023-01-02 |

Nothing was repaired. Flagged for review:

- Short sessions: NIFTY 17, Bank NIFTY 45, Sensex 77. Most miss 1 to 5 minutes. Some are special sessions (Saturday 2 Mar and 18 May 2024, Muhurat hour 21 Oct 2025). Bank NIFTY's first weeks in Aug 2021 start at 10:00.
- Rejected as outside 09:15 to 15:29: 61 rows in 2023 and 60 in 2024, for NIFTY and Sensex. These are evening Muhurat sessions. A trading-calendar table with special sessions is still to do.
- NIFTY 21 Oct 2021: only 43 minutes (14:47 to 15:29) in the archive. Bank NIFTY has no data at all for 20 Sep 2021, while NIFTY has.
- Two NIFTY candles with a range above 5%: 13 Mar and 23 Mar 2020 (COVID crash days). Probably real, not verified.

## Can minute data stand in for the official daily record? (measured, NSE vs archive)

Only for recent data, and never for the close. Share of days where BOTH the high and the low derived from the minute archive equal NSE's official values (within 0.01):

| Year | NIFTY 50 | Bank NIFTY |
|---|---:|---:|
| 2017 to 2021 | 11% to 43% | 0% |
| 2022, 2023 | 0% | 0% to 1% |
| 2024 | 72% | 72% |
| 2025 | 100% | 99% |
| 2026 | 98% | 99% |

- **Rule used here:** levels and any research on daily values use the official daily records, never minute-derived highs and lows, and never the last minute's close. Before 2025 the minute archive differs from the official values on most days.
- **2026 exceptions** (5 of 466 compared days): 6 Jan (Bank NIFTY low), 21 Aug (NIFTY high), 30 Nov (both), 7 Dec (NIFTY high). Where it differs the official high is higher than the minute high, i.e. the archive missed a brief spike.
- **The week of 14 to 18 Dec 2026** matched exactly on all 10 NIFTY and Bank NIFTY days, so Sensex highs and lows taken from the same archive for that week are likely right. That is an inference, not a measurement for Sensex.

## Parity with the prototype

`node tools/gen-parity-fixture.cjs` writes what `levels.js` produces for the six prototype dates, and a C# test must reproduce it. Results agree to the cent. In one case (16 Dec CPR top, exactly 25,932.725) the exact decimal result is 25,932.73 while JavaScript's floating point prints 25,932.72.

## Angel One (built and tested offline only)

The client is tested against a fake server. **It has never talked to the real Angel One API**, because this build
environment blocks that host and holds no credentials. Run these on your own machine first:

```sh
export MARKETLENS_ANGEL_API_KEY=...        # never commit these; they exist only in your shell or a .env file
export MARKETLENS_ANGEL_CLIENT_CODE=...
export MARKETLENS_ANGEL_PIN=...
export MARKETLENS_ANGEL_TOTP_SECRET=...    # the secret behind your authenticator app, not a 6-digit code
cd backend
dotnet run --project src/MarketLens.Cli -- angel-login                              # 1. does login work?
dotnet run --project src/MarketLens.Cli -- angel-quote                              # 2. live values and previous close
dotnet run --project src/MarketLens.Cli -- angel-compare-daily NIFTY50 2026-12-14 2026-12-21   # 3. compare with NSE records
dotnet run --project src/MarketLens.Cli -- angel-candles NIFTY50 2026-12-21 2026-12-21         # 4. store 1-minute candles
```

What the code does differently from TradingCompanion: one shared login with a lock, expiry read from the token itself,
one re-login after a rejected token (never a loop), a shared rate limit, timestamps read with their offset (or as IST,
never as the machine's local time), a failed chunk reported in the result instead of silently skipped, and no response
body or credential ever written to a log or an error.

Unverified until the first real run: the exact response format of the candle and quote calls, the request-size limits per
interval (taken from TradingCompanion's comments), the error codes treated as "token rejected" (`AG8001`, `AG8002`),
the placeholder IP and MAC headers (127.0.0.1, AA:BB:CC:DD:EE:FF, as TradingCompanion used), the four instrument tokens,
and whether Angel One's daily close equals the exchange's official close.

## Not done yet

Official daily closes for Sensex (a BSE index, not in NSE's file; enter with `add-daily` for now), the live WebSocket
feed, a trading and special-session calendar, automatic scheduling, an API for the frontend, and deployment of the API
and frontend containers. Docker compose here defines the database only and has not been run in this environment.


## API and morning job

`src/MarketLens.Api` (ASP.NET, .NET 10) serves the page and these endpoints. Set `MARKETLENS_DB`; optionally `MARKETLENS_FRONTEND_DIR` (the `frontend` folder) and `MARKETLENS_SCHEDULER=off` to skip the job.

| Endpoint | Returns |
|---|---|
| `GET /api/health` | `ok` when Postgres answers |
| `GET /api/prep?date=yyyy-MM-dd` | The nine levels per instrument: the stored morning snapshot, else computed from the stored records, else a reason why not |
| `GET /api/data/{code}` | The JSON the page reads (daily rows with their origin, and the last 25 sessions of minute candles) |
| `GET /api/quotes` | Live prices from Angel One; 503 when it is not configured |
| `GET /api/morning/status` | Which instruments have a snapshot for today |

**Morning job** (`MarketLens.Data/MorningJob.cs`, also `morning [<date>]` on the CLI): fetch NSE official closes up to yesterday, refresh the month's minute archive, then build the levels and store a snapshot per instrument. The API runs it weekdays from 08:45 IST, retrying every 10 minutes until 09:10, and never twice for the same day. If the newest daily record is more than 5 days older than the prep date it makes **no** levels and says so.

**Daily rows have an origin.** Official (NSE file, or BSE values you entered) always wins. A day with only minute candles is derived and marked provisional, and a close typed in with `add-close` is used for the close (the last minute is not the official close). Levels built from any non-official day are flagged provisional, which the page shows (Sensex today).

Live prices appear on the cards only when `/api/quotes` works; any failure leaves the archive values in place. Deploy: see `../infra/README.md`.
