using System.Globalization;
using MarketLens.AngelOne;
using MarketLens.Core;
using MarketLens.Data;
using Microsoft.EntityFrameworkCore;

if (args.Length == 0) return Usage();

try
{
    switch (args[0])
    {
        case "migrate":
        {
            await using var db = Db.Create();
            await db.Database.MigrateAsync();
            Console.WriteLine("Database is up to date.");
            return 0;
        }

        case "import-technovus" when args.Length == 3:
        {
            var inst = GetInstrument(args[1]);
            await using var db = Db.Create();
            var bytes = await File.ReadAllBytesAsync(args[2]);
            PrintImport(await new CandleImporter(db).ImportTechnovusAsync(inst.Code, Path.GetFileName(args[2]), bytes));
            return 0;
        }

        // Downloads whole months from the public archive, keeps an untouched copy of each file, then imports it.
        case "sync-technovus" when args.Length is 3 or 4:
        {
            var inst = GetInstrument(args[1]);
            var from = ParseMonth(args[2]);
            var to = args.Length == 4 ? ParseMonth(args[3]) : from;
            var rawDir = Path.Combine(Environment.GetEnvironmentVariable("MARKETLENS_RAW_DIR") ?? "data/raw", "technovus", inst.Code);
            if (from < inst.FirstMinuteDate) Console.WriteLine($"{inst.Name}: archive starts {inst.FirstMinuteDate:yyyy-MM-dd}; earlier months skipped.");
            await using var db = Db.Create();
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(120) };
            var failed = await TechnovusSync.RunAsync(db, http, inst, from, to, rawDir, (name, r) =>
            {
                if (r is null) { Console.WriteLine(name); return; }
                Console.Write($"{name}: "); PrintImport(r, brief: true);
            });
            return failed > 0 ? 2 : 0;
        }

        // One NSE file covers every NSE index, so it is downloaded once per date and parsed per instrument.
        case "fetch-nse" when args.Length is 2 or 3:
        {
            var from = ParseDate(args[1]);
            var to = args.Length == 3 ? ParseDate(args[2]) : from;
            await using var db = Db.Create();
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
            var r = await NseBackfill.RunAsync(db, http, from, to, Console.WriteLine);
            Console.WriteLine($"Saved {r.Saved}, already stored {r.AlreadyStored}, no file {r.NoFile}, failed {r.Failed}.");
            Console.WriteLine("Sensex is a BSE index: its official close is not in NSE's file. Enter it with add-daily.");
            return r.Failed > 0 ? 2 : 0;
        }

        // ---- Angel One. Credentials come only from MARKETLENS_ANGEL_* environment variables. ----

        // Logs in and prints nothing secret. Use it first to confirm the credentials and the TOTP secret work.
        case "angel-login" when args.Length == 1:
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
            var session = new AngelOneSession(http, AngelOneOptions.FromEnvironment());
            await session.GetJwtAsync();
            Console.WriteLine($"Login OK. Access token valid until {session.ExpiresAt.ToOffset(CandleValidator.IstOffset):yyyy-MM-dd HH:mm} IST.");
            return 0;
        }

        // Live quotes with the previous close. Prints only; nothing is stored.
        case "angel-quote":
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
            var (client, _) = MakeAngel(http);
            var wanted = args.Length > 1 ? args[1..].Select(GetInstrument).ToList() : Instrument.All.ToList();
            var tokens = wanted.GroupBy(i => i.Exchange).ToDictionary(g => g.Key, g => g.Select(i => i.AngelOneToken).ToArray());
            foreach (var q in await client.GetQuotesAsync(tokens))
            {
                var name = Instrument.All.FirstOrDefault(i => i.AngelOneToken == q.SymbolToken)?.Name ?? q.SymbolToken;
                Console.WriteLine($"{name,-11} ltp {q.Ltp:0.00}  open {q.Open:0.00}  high {q.High:0.00}  low {q.Low:0.00}  previous close {q.PreviousClose:0.00}  change {q.NetChange:0.00} ({q.PercentChange:0.00}%)");
            }
            return 0;
        }

        // Read-only: which MCX Gold and Crude Oil contracts the instrument master lists, and what history Angel One returns for them. Stores nothing.
        case "angel-mcx-probe":
        {
            using var plain = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
            await using var s = await plain.GetStreamAsync(ScripMaster.Url);
            var rows = await ScripMaster.ReadMcxFuturesAsync(s);
            var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
            Console.WriteLine($"MCX futures rows in the master: {rows.Count}");
            foreach (var w in CommodityPicker.Wanted)
                foreach (var r in rows.Where(r => r.Name == w.MasterName && CommodityPicker.TryParseExpiry(r.Expiry, out var e) && e >= today).OrderBy(r => { CommodityPicker.TryParseExpiry(r.Expiry, out var e); return e; }).Take(4))
                    Console.WriteLine($"  {w.Code,-9} token {r.Token,-7} {r.Symbol}  expiry {r.Expiry}");
            var chosen = CommodityPicker.Pick(rows, today);
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            var (client, _) = MakeAngel(http);
            foreach (var c in chosen)
            {
                Console.WriteLine($"=== {c.Code}  {c.Symbol}  token {c.Token}  expires {c.Expiry:yyyy-MM-dd}");
                foreach (var q in await client.GetQuotesAsync(new Dictionary<string, string[]> { ["MCX"] = [c.Token] }))
                    Console.WriteLine($"  quote: ltp {q.Ltp:0.00} open {q.Open:0.00} high {q.High:0.00} low {q.Low:0.00} previous close {q.PreviousClose:0.00} change {q.PercentChange:0.00}%");
                var nowIst = DateTime.UtcNow.AddHours(5.5);
                foreach (var (interval, days) in new[] { (AngelInterval.OneMinute, 6), (AngelInterval.FifteenMinute, 40), (AngelInterval.OneDay, 400) })
                {
                    try
                    {
                        var r = await new AngelHistoryFetcher(client).FetchAsync("MCX", c.Token, interval, nowIst.AddDays(-days).Date, nowIst);
                        var list = r.Candles.OrderBy(x => x.Start).ToList();
                        Console.WriteLine($"  {interval,-15} candles {list.Count,6}  requests {r.Chunks}  empty {r.EmptyChunks}  failed {r.Failed.Count}" +
                            (list.Count > 0 ? $"  first {list[0].Start.ToOffset(CandleValidator.IstOffset):yyyy-MM-dd HH:mm}  last {list[^1].Start.ToOffset(CandleValidator.IstOffset):yyyy-MM-dd HH:mm}" : ""));
                        if (interval == AngelInterval.OneMinute && list.Count > 0)
                            foreach (var g in list.GroupBy(x => DateOnly.FromDateTime(x.Start.ToOffset(CandleValidator.IstOffset).DateTime)).TakeLast(4))
                                Console.WriteLine($"      {g.Key:yyyy-MM-dd}  {g.Count(),4} candles  {g.Min(x => x.Start).ToOffset(CandleValidator.IstOffset):HH:mm} to {g.Max(x => x.Start).ToOffset(CandleValidator.IstOffset):HH:mm}  O {g.First().Open:0.00}  C {g.Last().Close:0.00}");
                        if (interval == AngelInterval.OneDay)
                            foreach (var x in list.TakeLast(3)) Console.WriteLine($"      {x.Start.ToOffset(CandleValidator.IstOffset):yyyy-MM-dd}  O {x.Open:0.00} H {x.High:0.00} L {x.Low:0.00} C {x.Close:0.00}");
                    }
                    catch (Exception ex) { Console.WriteLine($"  {interval,-15} not available ({ex.GetType().Name}: {(ex.Message.Length > 100 ? ex.Message[..100] : ex.Message)})"); }
                }
            }
            return 0;
        }

        // Fetches one-minute candles and stores them under ANGELONE_1MIN (a separate source from the archive).
        case "angel-candles" when args.Length == 4:
        {
            var inst = GetInstrument(args[1]);
            var from = ParseDate(args[2]).ToDateTime(new TimeOnly(9, 0));
            var to = ParseDate(args[3]).ToDateTime(new TimeOnly(15, 30));
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            var (client, _) = MakeAngel(http);
            var outcome = await new AngelHistoryFetcher(client).FetchAsync(inst.Exchange, inst.AngelOneToken, AngelInterval.OneMinute, from, to);
            Console.WriteLine($"Fetched {outcome.Candles.Count} candles in {outcome.Chunks} request(s); {outcome.EmptyChunks} empty; {outcome.SkippedRows} unreadable rows.");

            await using var db = Db.Create();
            var r = await new CandleImporter(db).StoreCandlesAsync(inst.Code,
                Sources.AngelOneMinute, outcome.Candles.Select(c => new Candle1m(c.Start, c.Open, c.High, c.Low, c.Close, c.Volume)));
            Console.WriteLine($"Accepted {r.Accepted}, inserted {r.Inserted}, rejected {r.Rejected}; {r.Sessions.Count(x => x.Complete)} of {r.Sessions.Count} sessions complete.");
            foreach (var i in r.Issues.Take(10)) Console.WriteLine($"  [{i.Kind}] {i.Where}: {i.Detail}");
            return ReportFailures(outcome.Failed);
        }

        // Stores Angel One DAILY candles as FINAL records under ANGELONE_DAILY. Today is never stored (its candle may still be forming).
        case "angel-store-daily" when args.Length == 4:
        {
            var inst = GetInstrument(args[1]);
            var from = ParseDate(args[2]);
            var to = ParseDate(args[3]);
            var yesterday = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5)).AddDays(-1);
            if (to > yesterday) to = yesterday;
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            var (client, _) = MakeAngel(http);
            var outcome = await new AngelHistoryFetcher(client).FetchAsync(inst.Exchange, inst.AngelOneToken, AngelInterval.OneDay,
                from.ToDateTime(TimeOnly.MinValue), to.ToDateTime(new TimeOnly(23, 59)));
            await using var db = Db.Create();
            var store = new DailyStore(db);
            int saved = 0, existing = 0, bad = 0;
            foreach (var c in outcome.Candles)
            {
                var date = DateOnly.FromDateTime(CandleValidator.ToIst(c.Start).DateTime);
                if (c.Low > c.High || c.Close < c.Low || c.Close > c.High || c.Open < c.Low || c.Open > c.High || c.Low <= 0) { bad++; continue; }
                if (await store.SaveFinalAsync(inst.Code, new DailyRecord(date, c.Open, c.High, c.Low, c.Close), Sources.AngelOneDaily)) saved++; else existing++;
            }
            Console.WriteLine($"{inst.Name}: fetched {outcome.Candles.Count} daily candles; saved {saved}, already stored {existing}, invalid {bad}.");
            return ReportFailures(outcome.Failed);
        }

        // Prints (and stores nothing) the 1-minute candles Angel One returns around the close of one day, including any after 15:29.
        case "angel-peek" when args.Length == 3:
        {
            var inst = GetInstrument(args[1]);
            var day = ParseDate(args[2]);
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            var (client, _) = MakeAngel(http);
            var outcome = await new AngelHistoryFetcher(client).FetchAsync(inst.Exchange, inst.AngelOneToken, AngelInterval.OneMinute,
                day.ToDateTime(new TimeOnly(15, 20)), day.ToDateTime(new TimeOnly(16, 10)));
            Console.WriteLine($"{inst.Name} {day:yyyy-MM-dd}: {outcome.Candles.Count} candles from 15:20 to 16:10 IST.");
            foreach (var c in outcome.Candles.OrderBy(c => c.Start))
                Console.WriteLine($"  {CandleValidator.ToIst(c.Start):HH:mm} O {c.Open:0.00} H {c.High:0.00} L {c.Low:0.00} C {c.Close:0.00}");
            return ReportFailures(outcome.Failed);
        }

        // Fetches daily candles and COMPARES them with the stored official records. Writes nothing.
        case "angel-compare-daily" when args.Length == 4:
        {
            var inst = GetInstrument(args[1]);
            var from = ParseDate(args[2]).ToDateTime(TimeOnly.MinValue);
            var to = ParseDate(args[3]).ToDateTime(new TimeOnly(23, 59));
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            var (client, _) = MakeAngel(http);
            var outcome = await new AngelHistoryFetcher(client).FetchAsync(inst.Exchange, inst.AngelOneToken, AngelInterval.OneDay, from, to);

            // A daily candle is stamped at the session start, so its IST calendar date is the trading date.
            var angel = outcome.Candles.Select(c => new DailyRecord(DateOnly.FromDateTime(CandleValidator.ToIst(c.Start).DateTime), c.Open, c.High, c.Low, c.Close)).ToList();
            await using var db = Db.Create();
            var official = (await new DailyStore(db).FinalRecordsAsync(inst.Code, inst.OfficialDailySource))
                .Where(r => r.Date >= DateOnly.FromDateTime(from) && r.Date <= DateOnly.FromDateTime(to)).ToList();

            var cmp = DailyComparison.Compare(official, angel, 0.01m);
            Console.WriteLine($"{inst.Name}: {official.Count} official days, {angel.Count} Angel One days. Matching on all four values: {cmp.Matched}.");
            foreach (var d in cmp.Differences.Take(40))
                Console.WriteLine($"  {d.Date:yyyy-MM-dd} {d.Field,-5} official {d.Reference:0.00}  angel {d.Other:0.00}  difference {d.Delta:+0.00;-0.00}");
            if (cmp.Differences.Count > 40) Console.WriteLine($"  ... and {cmp.Differences.Count - 40} more differences.");
            if (cmp.MissingInOther.Count > 0) Console.WriteLine($"  In official records but not from Angel One: {string.Join(", ", cmp.MissingInOther.Take(10).Select(d => d.ToString("yyyy-MM-dd")))}");
            if (cmp.MissingInReference.Count > 0) Console.WriteLine($"  From Angel One but no official record: {string.Join(", ", cmp.MissingInReference.Take(10).Select(d => d.ToString("yyyy-MM-dd")))}");
            return ReportFailures(outcome.Failed);
        }

        // Official daily values entered by hand (used for Sensex until an automatic BSE source exists).
        // Cross-checks the high and low against stored minute data and refuses a record that disagrees by more than 1 point.
        case "add-daily" when args.Length == 7:
        {
            var inst = GetInstrument(args[1]);
            var date = ParseDate(args[2]);
            var o = ParseDec(args[3]); var h = ParseDec(args[4]); var l = ParseDec(args[5]); var c = ParseDec(args[6]);
            new OhlcPeriod(h, l, c).Validate("Entered record");
            if (o < l || o > h) throw new ArgumentException("Open must lie between low and high.");

            await using var db = Db.Create();
            var dayStart = new DateTimeOffset(date.ToDateTime(new TimeOnly(0, 0)), CandleValidator.IstOffset).UtcDateTime;
            var minutes = CandleMerge.OnePerMinute(await db.Candles1m.Where(x => x.Instrument == inst.Code && x.StartUtc >= dayStart && x.StartUtc < dayStart.AddDays(1)).ToListAsync());
            if (minutes.Count > 0)
            {
                var mh = minutes.Max(x => x.High); var ml = minutes.Min(x => x.Low);
                Console.WriteLine($"Minute data for the day: high {mh:0.00}, low {ml:0.00} ({minutes.Count} candles).");
                if (Math.Abs(mh - h) > 1m || Math.Abs(ml - l) > 1m)
                    throw new ArgumentException("High or low differs from the stored minute data by more than 1 point. Check the numbers. Nothing was saved.");
            }
            else Console.WriteLine("No minute data stored for that day: high and low are not cross-checked.");

            var saved = await new DailyStore(db).SaveFinalAsync(inst.Code, new DailyRecord(date, o, h, l, c), inst.OfficialDailySource);
            Console.WriteLine(saved ? $"Saved {inst.Name} {date:yyyy-MM-dd} as FINAL under {inst.OfficialDailySource}." : "A record for that date and source already exists. Nothing changed.");
            return 0;
        }

        case "levels" when args.Length == 3:
        {
            var inst = GetInstrument(args[1]);
            var prep = ParseDate(args[2]);
            await using var db = Db.Create();
            var records = await new DailyStore(db).FinalRecordsAsync(inst.Code, inst.OfficialDailySource);
            var (prev, week, lv) = PrepLevelService.Build(records, prep);

            Console.WriteLine($"{inst.Name} levels for {prep:ddd dd MMM yyyy}");
            Console.WriteLine($"Previous session {prev.Date:yyyy-MM-dd} ({inst.OfficialDailySource}): H {prev.High:0.00} L {prev.Low:0.00} C {prev.Close:0.00}");
            Console.WriteLine($"Previous completed week: H {week.High:0.00} L {week.Low:0.00} C {week.Close:0.00}");
            Console.WriteLine();
            foreach (var (name, price) in LevelList(lv)) Console.WriteLine($"{name,-12}{price,10:0.00}");
            return 0;
        }

        // Writes the static data files the frontend reads (the API serves the same JSON live). Reads the database only.
        case "export-frontend" when args.Length == 2:
        {
            Directory.CreateDirectory(args[1]);
            await using var db = Db.Create();
            foreach (var inst in Instrument.All)
            {
                var file = Path.Combine(args[1], inst.Code + ".json");
                await File.WriteAllTextAsync(file, await FrontendExport.BuildJsonAsync(db, inst, null));
                Console.WriteLine($"{inst.Code} -> {file}");
            }
            return 0;
        }

        // A close entered by hand, for a day that has no official record. Only used to derive a provisional daily row.
        case "add-close" when args.Length is 4 or 5:
        {
            var inst = GetInstrument(args[1]);
            var date = ParseDate(args[2]);
            var close = ParseDec(args[3]);
            await using var db = Db.Create();
            if (await db.DailyBars.AnyAsync(d => d.Instrument == inst.Code && d.TradingDate == date && d.Source == inst.OfficialDailySource))
                throw new ArgumentException("An official record already exists for that date; a manual close is not needed.");
            var row = await db.ManualCloses.FirstOrDefaultAsync(m => m.Instrument == inst.Code && m.TradingDate == date);
            if (row is null) db.ManualCloses.Add(row = new ManualCloseRow { Instrument = inst.Code, TradingDate = date });
            row.Close = close; row.Note = args.Length == 5 ? args[4] : "entered by hand"; row.EnteredAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync();
            Console.WriteLine($"Saved {inst.Name} {date:yyyy-MM-dd} close {close:0.00}. Days that use it are shown as provisional.");
            return 0;
        }

        // The same job the server runs at 08:45 IST. Safe to re-run; each run adds a new snapshot.
        case "morning" when args.Length is 1 or 2:
        {
            var prep = args.Length == 2 ? ParseDate(args[1]) : DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
            await using var db = Db.Create();
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(120) };
            var report = await MorningJob.RunAsync(db, http, prep, Environment.GetEnvironmentVariable("MARKETLENS_RAW_DIR") ?? "data/raw");
            foreach (var l in report.Log) Console.WriteLine(l);
            foreach (var r in report.Results)
            {
                if (r.Payload is null) { Console.WriteLine($"{r.Instrument}: NO LEVELS. {r.Problem}"); continue; }
                Console.WriteLine($"{r.Instrument}: levels for {prep:yyyy-MM-dd}{(r.Payload.Provisional ? " (provisional)" : "")}");
                foreach (var l in r.Payload.Levels) Console.WriteLine($"  {l.Name,-20}{l.Value,12:0.00}");
            }
            return report.AllOk ? 0 : 2;
        }

        default:
            return Usage();
    }
}
catch (MissingDataException ex)
{
    Console.Error.WriteLine("No levels: " + ex.Message);
    return 3;
}
catch (Exception ex) when (ex is InvalidOperationException or FormatException or IOException or DbUpdateException or ArgumentException or AngelOneException)
{
    Console.Error.WriteLine("Error: " + ex.Message);
    return 1;
}

static (AngelOneClient Client, AngelOneSession Session) MakeAngel(HttpClient http)
{
    var options = AngelOneOptions.FromEnvironment();
    var session = new AngelOneSession(http, options);
    return (new AngelOneClient(http, session, options), session);
}

static int ReportFailures(IReadOnlyList<FailedRange> failed)
{
    if (failed.Count == 0) return 0;
    Console.WriteLine($"{failed.Count} range(s) could NOT be fetched. Rerun to fill them:");
    foreach (var f in failed.Take(20)) Console.WriteLine($"  {f.FromIst:yyyy-MM-dd HH:mm} to {f.ToIst:yyyy-MM-dd HH:mm}: {f.Reason}");
    return 2;
}

static Instrument GetInstrument(string code) =>
    Instrument.Find(code) ?? throw new ArgumentException(
        $"Unknown instrument '{code}'. Use one of: {string.Join(", ", Instrument.All.Select(i => i.Code))}.");

static void PrintImport(ImportResult r, bool brief = false)
{
    if (r.AlreadyImported) { Console.WriteLine("this exact file was already imported. Nothing changed."); return; }
    Console.WriteLine($"read {r.Read}, accepted {r.Accepted}, inserted {r.Inserted}, rejected {r.Rejected}; " +
                      $"{r.Sessions.Count(s => s.Complete)} of {r.Sessions.Count} sessions complete.");
    foreach (var i in r.Issues.Take(brief ? 5 : 25)) Console.WriteLine($"  [{i.Kind}] {i.Where}: {i.Detail}");
    if (r.Issues.Count > (brief ? 5 : 25)) Console.WriteLine($"  ... and {r.Issues.Count - (brief ? 5 : 25)} more.");
}

static IEnumerable<(string, decimal)> LevelList(Levels l) =>
    new (string, decimal)[]
    {
        ("PDH", l.PDH), ("WP", l.WP), ("R1", l.R1), ("CPR top", l.CPR.High), ("CPR pivot", l.CPR.Pivot),
        ("CPR bottom", l.CPR.Low), ("PDC", l.PDC), ("PDL", l.PDL), ("S1", l.S1),
    }.OrderByDescending(x => x.Item2);

static decimal ParseDec(string s) =>
    decimal.Parse(s, NumberStyles.Number, CultureInfo.InvariantCulture);

static DateOnly ParseDate(string s) =>
    DateOnly.ParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture);

static DateOnly ParseMonth(string s) =>
    DateOnly.ParseExact(s + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture);

static int Usage()
{
    Console.WriteLine("""
        MarketLens. Instruments: NIFTY50, BANKNIFTY, SENSEX
          migrate                                  create or update the Postgres tables
          import-technovus <INSTR> <file.csv>      load one Technovus 1-minute file (validated, re-runnable)
          sync-technovus <INSTR> <yyyy-MM> [<yyyy-MM>]
                                                   download months from the public archive, keep a raw copy, import
          fetch-nse <from> [<to>]                  NSE official daily closes for NIFTY50 and BANKNIFTY (yyyy-MM-dd). Ranges skip weekends; give one date to fetch a weekend session
          angel-login                              check the Angel One credentials (MARKETLENS_ANGEL_API_KEY, _CLIENT_CODE, _PIN, _TOTP_SECRET)
          angel-quote [<INSTR> ...]                live quotes incl. previous close (prints only)
          angel-candles <INSTR> <from> <to>        fetch 1-minute candles, store as ANGELONE_1MIN
          angel-store-daily <INSTR> <from> <to>    store Angel One daily candles as ANGELONE_DAILY (Sensex's official source)
        angel-compare-daily <INSTR> <from> <to>  compare Angel One daily candles with the official records (writes nothing)
          add-daily <INSTR> <date> <open> <high> <low> <close>
                                                   enter an official daily record by hand (cross-checked against minute data)
          levels <INSTR> <prep-date>               morning levels from stored FINAL official records
          export-frontend <dir>                    write the JSON files the frontend reads
          add-close <INSTR> <date> <close> [note]  a typed-in close for a day with no official record (provisional)
          morning [<prep-date>]                    run the morning job now: fetch, then build and store the levels
        Set MARKETLENS_DB to a Postgres connection string first. Raw files go to data/raw (MARKETLENS_RAW_DIR to change).
        """);
    return 1;
}
