using System.Security.Cryptography;
using MarketLens.Core;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Data;

public sealed record ImportResult(bool AlreadyImported, int Read, int Accepted, int Inserted, int Rejected,
    IReadOnlyList<DataIssue> Issues, IReadOnlyList<SessionSummary> Sessions);

public static class Sources
{
    public const string TechnovusMinute = "TECHNOVUS_1MIN";
    public const string NseIndexClose = "NSE_IND_CLOSE";
    /// <summary>Official BSE values typed in by the user (no automatic BSE source yet).</summary>
    public const string BseManual = "BSE_MANUAL";
    /// <summary>Candles fetched from Angel One. A separate source, so they never overwrite or mix with the archive.</summary>
    public const string AngelOneMinute = "ANGELONE_1MIN";
    /// <summary>Daily candles from Angel One. Used as the official daily record only for instruments NSE does not publish (Sensex).</summary>
    public const string AngelOneDaily = "ANGELONE_DAILY";
}

/// <summary>Loads validated candles. Re-running the same file is a no-op; existing rows are never modified.</summary>
public sealed class CandleImporter(MarketLensDb db)
{
    public async Task<ImportResult> ImportTechnovusAsync(string instrument, string fileName, byte[] content, CancellationToken ct = default)
    {
        var sha = Convert.ToHexString(SHA256.HashData(content)).ToLowerInvariant();
        if (await db.ImportedFiles.AnyAsync(f => f.Source == Sources.TechnovusMinute && f.Sha256 == sha, ct))
            return new ImportResult(true, 0, 0, 0, 0, [], []);

        using var reader = new StreamReader(new MemoryStream(content));
        var (parsed, parseIssues) = TechnovusCsv.Parse(reader);
        var report = CandleValidator.Validate(parsed);
        var issues = parseIssues.Concat(report.Issues).ToList();

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var inserted = await InsertNewAsync(instrument, Sources.TechnovusMinute, report.Accepted, ct);
        var rejected = parseIssues.Count + report.Issues.Count(i => i.Kind is not IssueKind.IncompleteSession);
        db.ImportedFiles.Add(new ImportedFileRow
        {
            Name = fileName, Sha256 = sha, Source = Sources.TechnovusMinute,
            RowsRead = parsed.Count + parseIssues.Count,
            RowsAccepted = report.Accepted.Count, RowsRejected = rejected,
            ImportedAtUtc = DateTime.UtcNow,
        });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return new ImportResult(false, parsed.Count + parseIssues.Count, report.Accepted.Count, inserted, rejected, issues, report.Sessions);
    }

    /// <summary>
    /// Validates candles from any source and stores the ones not already stored for THAT source. Existing rows are
    /// never changed. Used for Angel One data, which has no file to hash.
    /// </summary>
    public async Task<ImportResult> StoreCandlesAsync(string instrument, string source, IEnumerable<Candle1m> candles, CancellationToken ct = default)
    {
        var all = candles.ToList();
        var report = CandleValidator.Validate(all);
        var inserted = await InsertNewAsync(instrument, source, report.Accepted, ct);
        await db.SaveChangesAsync(ct);
        var rejected = report.Issues.Count(i => i.Kind is not IssueKind.IncompleteSession);
        return new ImportResult(false, all.Count, report.Accepted.Count, inserted, rejected, report.Issues, report.Sessions);
    }

    private async Task<int> InsertNewAsync(string instrument, string source, IReadOnlyList<Candle1m> accepted, CancellationToken ct)
    {
        if (accepted.Count == 0) return 0;
        var minUtc = accepted.Min(c => c.StartUtc).UtcDateTime;
        var maxUtc = accepted.Max(c => c.StartUtc).UtcDateTime;
        var existing = (await db.Candles1m
            .Where(c => c.Instrument == instrument && c.Source == source && c.StartUtc >= minUtc && c.StartUtc <= maxUtc)
            .Select(c => c.StartUtc).ToListAsync(ct)).Select(d => DateTime.SpecifyKind(d, DateTimeKind.Utc)).ToHashSet();

        var rows = accepted.Where(c => !existing.Contains(c.StartUtc.UtcDateTime)).Select(c => new Candle1mRow
        {
            Instrument = instrument, StartUtc = c.StartUtc.UtcDateTime,
            Open = c.Open, High = c.High, Low = c.Low, Close = c.Close, Volume = c.Volume, Source = source,
        }).ToList();
        db.Candles1m.AddRange(rows);
        return rows.Count;
    }
}

/// <summary>Stores official daily records and hands out only FINAL ones for level calculation.</summary>
public sealed class DailyStore(MarketLensDb db)
{
    public async Task<bool> SaveFinalAsync(string instrument, DailyRecord r, string source, CancellationToken ct = default)
    {
        var exists = await db.DailyBars.AnyAsync(d => d.Instrument == instrument && d.TradingDate == r.Date && d.Source == source, ct);
        if (exists) return false;
        db.DailyBars.Add(new DailyBarRow
        {
            Instrument = instrument, TradingDate = r.Date, Source = source, Status = DailyStatus.Final,
            Open = r.Open, High = r.High, Low = r.Low, Close = r.Close, FetchedAtUtc = DateTime.UtcNow,
        });
        await db.SaveChangesAsync(ct);
        return true;
    }

    public async Task<List<DailyRecord>> FinalRecordsAsync(string instrument, string source, CancellationToken ct = default)
        => (await db.DailyBars
            .Where(d => d.Instrument == instrument && d.Source == source && d.Status == DailyStatus.Final)
            .OrderBy(d => d.TradingDate).ToListAsync(ct))
            .Select(d => new DailyRecord(d.TradingDate, d.Open, d.High, d.Low, d.Close)).ToList();
}
