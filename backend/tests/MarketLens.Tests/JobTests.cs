using MarketLens.Api;
using MarketLens.Core;
using MarketLens.Data;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Tests;

public class SchedulerTests
{
    private static DateTime Ist(int y, int mo, int d, int h, int mi) => new DateTime(y, mo, d, h, mi, 0, DateTimeKind.Utc).AddHours(-5.5);

    [Theory]
    [InlineData(8, 44, false)]   // before 08:45 IST
    [InlineData(8, 45, true)]
    [InlineData(9, 10, true)]
    [InlineData(9, 11, false)]   // gave up
    public void Runs_only_between_0845_and_0910_ist(int h, int m, bool expected)
        => Assert.Equal(expected, MorningScheduler.ShouldRun(Ist(2026, 12, 22, h, m), DateTime.MinValue, alreadyDone: false));

    [Fact]
    public void Does_not_run_on_weekends_when_done_or_before_the_retry_time()
    {
        Assert.False(MorningScheduler.ShouldRun(Ist(2026, 12, 19, 8, 50), DateTime.MinValue, false));   // Saturday
        Assert.False(MorningScheduler.ShouldRun(Ist(2026, 12, 22, 8, 50), DateTime.MinValue, true));    // already done today
        var now = Ist(2026, 12, 22, 8, 50);
        Assert.False(MorningScheduler.ShouldRun(now, now.AddMinutes(10), false));                       // retry not due yet
    }
}

/// <summary>Needs a real Postgres: skipped unless MARKETLENS_TEST_DB is set.</summary>
public class PrepJobTests : IAsyncLifetime
{
    private readonly string? _server = Environment.GetEnvironmentVariable("MARKETLENS_TEST_DB");
    private readonly string _dbName = "ml_test_" + Guid.NewGuid().ToString("N")[..8];
    private MarketLensDb? _db;

    public async Task InitializeAsync()
    {
        if (_server is null) return;
        _db = Db.Create($"{_server};Database={_dbName}");
        await _db.Database.MigrateAsync();
    }

    public async Task DisposeAsync()
    {
        if (_db is null) return;
        await _db.Database.EnsureDeletedAsync();
        await _db.DisposeAsync();
    }

    private static DailyRecord Day(string date, decimal h, decimal l, decimal c) => new(DateOnly.Parse(date), l, h, l, c);

    private async Task SeedNiftyAsync(string lastDate = "2026-12-21")
    {
        var store = new DailyStore(_db!);
        // The week of 14 to 18 Dec 2026 and 21 Dec, official values.
        foreach (var r in new[]
        {
            Day("2026-12-14", 26050.20m, 25800m, 25900m), Day("2026-12-15", 25950m, 25455.90m, 25600m),
            Day("2026-12-16", 25900m, 25600m, 25700m),    Day("2026-12-17", 25850m, 25500m, 25650m),
            Day("2026-12-18", 25819.60m, 25543.30m, 25728.55m), Day("2026-12-21", 25761.15m, 25532.85m, 25562.55m),
        }.Where(r => r.Date <= DateOnly.Parse(lastDate)))
            await store.SaveFinalAsync("NIFTY50", r, Sources.NseIndexClose);
    }

    [SkippableFact]
    public async Task Builds_nine_levels_from_official_records_and_stores_a_snapshot()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        await SeedNiftyAsync();
        var prep = await PrepBuilder.BuildAsync(_db!, Instrument.Nifty50, new DateOnly(2026, 12, 22));

        Assert.NotNull(prep.Payload);
        Assert.False(prep.Payload!.Provisional);
        Assert.Equal(9, prep.Payload.Levels.Count);
        Assert.Equal(25562.55m, prep.Payload.PreviousClose);
        Assert.Equal(new[] { 25761.15m, 25744.88m, 25704.85m }, prep.Payload.Levels.Take(3).Select(l => Math.Round(l.Value, 2)).ToArray());
        Assert.Equal(prep.Payload.Levels.OrderByDescending(l => l.Value).Select(l => l.Id), prep.Payload.Levels.Select(l => l.Id));

        await PrepBuilder.SaveSnapshotAsync(_db!, prep.Payload);
        var back = await PrepBuilder.LatestSnapshotAsync(_db!, "NIFTY50", new DateOnly(2026, 12, 22));
        Assert.Equal(prep.Payload.Levels, back!.Levels);
    }

    [SkippableFact]
    public async Task Refuses_to_make_levels_from_stale_data()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        await SeedNiftyAsync("2026-12-18");
        // Prep date 29 Dec with the newest record on 18 Dec: far too old, so no levels rather than wrong ones.
        var prep = await PrepBuilder.BuildAsync(_db!, Instrument.Nifty50, new DateOnly(2026, 12, 29));
        Assert.Null(prep.Payload);
        Assert.Contains("not up to date", prep.Problem);
    }

    [SkippableFact]
    public async Task A_day_without_an_official_record_is_derived_from_minutes_and_marked_provisional()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        var sensex = Instrument.Sensex;
        var store = new DailyStore(_db!);
        await store.SaveFinalAsync("SENSEX", Day("2026-12-21", 83802.17m, 83109.14m, 83277.82m) with { Open = 83613.89m }, sensex.OfficialDailySource);

        // Minute candles for 18 Dec (no official record), with a typed-in close.
        var start = new DateTimeOffset(2026, 12, 18, 9, 15, 0, CandleValidator.IstOffset);
        var candles = Enumerable.Range(0, 3).Select(i => new Candle1m(start.AddMinutes(i), 100m + i, 110m + i, 90m + i, 105m + i, 1)).ToList();
        await new CandleImporter(_db!).StoreCandlesAsync("SENSEX", Sources.TechnovusMinute, candles);
        _db!.ManualCloses.Add(new ManualCloseRow { Instrument = "SENSEX", TradingDate = new DateOnly(2026, 12, 18), Close = 104m, Note = "test", EnteredAtUtc = DateTime.UtcNow });
        await _db.SaveChangesAsync();

        var series = await DailySeries.BuildAsync(_db, sensex, new DateOnly(2026, 12, 1));
        var derived = series.Single(s => s.Record.Date == new DateOnly(2026, 12, 18));
        Assert.Equal(DailyOrigin.FromMinutesManualClose, derived.Origin);
        Assert.Equal(104m, derived.Record.Close);       // the typed close, not the last minute's 107
        Assert.Equal(112m, derived.Record.High);
        Assert.Equal(90m, derived.Record.Low);
        Assert.Equal(DailyOrigin.Official, series.Single(s => s.Record.Date == new DateOnly(2026, 12, 21)).Origin);
    }

    [SkippableFact]
    public async Task An_official_record_always_wins_over_minute_data()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        await new DailyStore(_db!).SaveFinalAsync("NIFTY50", Day("2026-12-21", 25761.15m, 25532.85m, 25562.55m), Sources.NseIndexClose);
        var start = new DateTimeOffset(2026, 12, 21, 9, 15, 0, CandleValidator.IstOffset);
        await new CandleImporter(_db!).StoreCandlesAsync("NIFTY50", Sources.TechnovusMinute,
            [new Candle1m(start, 25500m, 25600m, 25400m, 25553.70m, 1)]);
        var series = await DailySeries.BuildAsync(_db!, Instrument.Nifty50, new DateOnly(2026, 12, 1));
        var day = Assert.Single(series);
        Assert.Equal(DailyOrigin.Official, day.Origin);
        Assert.Equal(25562.55m, day.Record.Close);   // never the last minute's 25,553.70
    }
}
