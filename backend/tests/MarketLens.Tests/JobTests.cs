using MarketLens.Api;
using MarketLens.Core;
using MarketLens.Data;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Tests;

public class SchedulerTests
{
    private static DateTime Ist(int y, int mo, int d, int h, int mi) => new DateTime(y, mo, d, h, mi, 0, DateTimeKind.Utc).AddHours(-5.5);

    [Theory]
    [InlineData(8, 44, null)]            // before the morning window
    [InlineData(8, 45, "2026-12-22")]    // morning: levels for today
    [InlineData(9, 10, "2026-12-22")]
    [InlineData(9, 11, null)]
    [InlineData(17, 29, null)]
    [InlineData(17, 30, "2026-12-23")]   // evening: levels for the next trading day
    [InlineData(20, 0, "2026-12-23")]
    [InlineData(20, 1, null)]
    public void Prep_date_depends_on_the_time_window(int h, int m, string? expected)
        => Assert.Equal(expected is null ? null : DateOnly.Parse(expected), MorningScheduler.PrepDateFor(Ist(2026, 12, 22, h, m)));

    [Fact]
    public void Friday_evening_prepares_monday()
        => Assert.Equal(new DateOnly(2026, 12, 28), MorningScheduler.PrepDateFor(Ist(2026, 12, 25, 18, 0)));

    [Fact]
    public void Does_not_run_on_weekends_when_done_or_before_the_retry_time()
    {
        Assert.False(MorningScheduler.ShouldRun(Ist(2026, 12, 19, 8, 50), DateTime.MinValue, false));   // Saturday
        Assert.False(MorningScheduler.ShouldRun(Ist(2026, 12, 22, 8, 50), DateTime.MinValue, true));    // already done
        var now = Ist(2026, 12, 22, 8, 50);
        Assert.False(MorningScheduler.ShouldRun(now, now.AddMinutes(10), false));                       // retry not due yet
        Assert.True(MorningScheduler.ShouldRun(now, now, false));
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
    public async Task The_automatic_job_refuses_levels_from_an_older_day_than_the_one_before()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        await SeedNiftyAsync();   // newest record: Mon 21 Dec
        // Wed 23 Dec prep needs Tue 22 Dec's close. Lenient mode would quietly use 21 Dec; strict mode must refuse.
        var lenient = await PrepBuilder.BuildAsync(_db!, Instrument.Nifty50, new DateOnly(2026, 12, 23));
        Assert.NotNull(lenient.Payload);
        var strict = await PrepBuilder.BuildAsync(_db!, Instrument.Nifty50, new DateOnly(2026, 12, 23), strict: true);
        Assert.Null(strict.Payload);
        Assert.Contains("not published yet", strict.Problem);
        // Tue 22 Dec prep (previous session = Mon 21 Dec) is fine in strict mode.
        Assert.NotNull((await PrepBuilder.BuildAsync(_db!, Instrument.Nifty50, new DateOnly(2026, 12, 22), strict: true)).Payload);
    }

    [SkippableFact]
    public async Task Export_for_a_past_date_contains_only_earlier_days()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        await SeedNiftyAsync();
        var json = await FrontendExport.BuildJsonAsync(_db!, Instrument.Nifty50, new DateOnly(2026, 12, 17));
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        var dates = doc.RootElement.GetProperty("day").EnumerateArray().Select(d => d[0].GetString()!).ToList();
        Assert.Equal("2026-12-16", dates[^1]);          // nothing on or after the requested date
        Assert.DoesNotContain("2026-12-21", dates);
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
