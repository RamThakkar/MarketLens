using MarketLens.Core;
using MarketLens.Data;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Tests;

/// <summary>Runs against a real Postgres. Skipped unless MARKETLENS_TEST_DB is set (a server, not a database name).</summary>
public class DatabaseTests : IAsyncLifetime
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

    private static byte[] Csv(params string[] rows) =>
        System.Text.Encoding.UTF8.GetBytes(string.Join("\n", ["Epoch,Timestamp,Open,High,Low,Close,Volume", .. rows]) + "\n");

    private static string Row(DateTimeOffset ist, decimal o, decimal h, decimal l, decimal c) =>
        $"{ist.ToUnixTimeSeconds()},{ist:yyyy-MM-dd'T'HH:mm:ss},{o},{h},{l},{c},10";

    [SkippableFact]
    public async Task Import_is_validated_and_rerunning_the_same_file_changes_nothing()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        var t = new DateTimeOffset(2026, 12, 21, 9, 15, 0, CandleValidator.IstOffset);
        var bytes = Csv(Row(t, 10, 11, 9, 10), Row(t.AddMinutes(1), 10, 12, 9, 11), Row(t.AddMinutes(2), 10, 5, 9, 11)); // last is invalid
        var importer = new CandleImporter(_db!);

        var first = await importer.ImportTechnovusAsync("NIFTY50", "a.csv", bytes);
        Assert.Equal(2, first.Inserted);
        Assert.Contains(first.Issues, i => i.Kind == IssueKind.InvalidOhlc);

        var second = await importer.ImportTechnovusAsync("NIFTY50", "a.csv", bytes);
        Assert.True(second.AlreadyImported);
        Assert.Equal(2, await _db!.Candles1m.CountAsync());

        // Stored as the exact UTC instant: 09:15 IST is 03:45 UTC.
        var stored = await _db.Candles1m.OrderBy(c => c.StartUtc).FirstAsync();
        Assert.Equal(new DateTime(2026, 12, 21, 3, 45, 0, DateTimeKind.Utc), DateTime.SpecifyKind(stored.StartUtc, DateTimeKind.Utc));
    }

    [SkippableFact]
    public async Task The_database_refuses_an_impossible_candle_even_if_code_forgets_to_check()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        _db!.Candles1m.Add(new Candle1mRow { Instrument = "NIFTY50", StartUtc = DateTime.UtcNow, Open = 10, High = 5, Low = 9, Close = 9, Source = "X" });
        await Assert.ThrowsAsync<DbUpdateException>(() => _db.SaveChangesAsync());
    }

    [SkippableFact]
    public async Task Daily_store_keeps_first_value_and_only_returns_final_records_of_the_requested_source()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        var store = new DailyStore(_db!);
        var rec = new DailyRecord(new(2026, 12, 21), 25730.15m, 25761.15m, 25532.85m, 25562.55m);
        Assert.True(await store.SaveFinalAsync("NIFTY50", rec, Sources.NseIndexClose));
        Assert.False(await store.SaveFinalAsync("NIFTY50", rec with { Close = 25553.70m }, Sources.NseIndexClose)); // no overwrite

        _db!.DailyBars.Add(new DailyBarRow { Instrument = "NIFTY50", TradingDate = new(2026, 12, 18), Open = 1, High = 3, Low = 1, Close = 2,
            Source = Sources.NseIndexClose, Status = DailyStatus.Provisional, FetchedAtUtc = DateTime.UtcNow });
        await _db.SaveChangesAsync();

        var final = await store.FinalRecordsAsync("NIFTY50", Sources.NseIndexClose);
        var only = Assert.Single(final);
        Assert.Equal(25562.55m, only.Close);   // original kept, provisional excluded
        Assert.Empty(await store.FinalRecordsAsync("NIFTY50", "OTHER"));
    }

    [SkippableFact]
    public async Task Angel_candles_are_kept_apart_from_the_archive_and_never_stored_twice()
    {
        Skip.If(_db is null, "MARKETLENS_TEST_DB not set");
        var t = new DateTimeOffset(2026, 12, 21, 9, 15, 0, CandleValidator.IstOffset);
        var candles = new[] { new Candle1m(t, 10, 11, 9, 10, 5), new Candle1m(t.AddMinutes(1), 10, 12, 9, 11, 6) };
        var importer = new CandleImporter(_db!);

        // Same minute already stored from the archive: Angel One's copy must be added beside it, not instead of it.
        await importer.ImportTechnovusAsync("NIFTY50", "a.csv", Csv(Row(t, 10, 11, 9, 10)));
        var first = await importer.StoreCandlesAsync("NIFTY50", Sources.AngelOneMinute, candles);
        var again = await importer.StoreCandlesAsync("NIFTY50", Sources.AngelOneMinute, candles);

        Assert.Equal(2, first.Inserted);
        Assert.Equal(0, again.Inserted);
        Assert.Equal(1, await _db!.Candles1m.CountAsync(c => c.Source == Sources.TechnovusMinute));
        Assert.Equal(2, await _db.Candles1m.CountAsync(c => c.Source == Sources.AngelOneMinute));
    }
}
