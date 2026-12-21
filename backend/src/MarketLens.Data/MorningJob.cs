using System.Text.Json;
using MarketLens.Core;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Data;

public sealed record LevelLine(string Id, string Name, decimal Value);

public sealed record PrepPayload(
    string Instrument, string Name, DateOnly PrepDate, DateOnly PreviousSession, string DailySource, bool Provisional,
    decimal PreviousHigh, decimal PreviousLow, decimal PreviousClose, decimal WeekHigh, decimal WeekLow, decimal WeekClose,
    IReadOnlyList<LevelLine> Levels);

public sealed record InstrumentPrep(string Instrument, PrepPayload? Payload, string? Problem);

/// <summary>
/// Turns stored daily records into the nine levels for one morning. It refuses (with a reason) when the data is not
/// up to date, and never substitutes or invents a value.
/// </summary>
public static class PrepBuilder
{
    /// <summary>The previous session may be at most this many days before the prep date (a long weekend plus a holiday).</summary>
    public const int MaxStaleDays = 5;

    public static DateOnly PreviousWeekday(DateOnly d)
    {
        do d = d.AddDays(-1); while (d.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday);
        return d;
    }

    /// <param name="strict">true (used by the automatic job): the previous session must be the last weekday before the prep
    /// date. If NSE has not published yet, or it was a holiday, no levels are made rather than levels from an older day.</param>
    public static async Task<InstrumentPrep> BuildAsync(MarketLensDb db, Instrument inst, DateOnly prepDate, bool strict = false, CancellationToken ct = default)
    {
        var series = await DailySeries.BuildAsync(db, inst, prepDate.AddDays(-28), ct);
        try
        {
            var (prev, week, lv) = PrepLevelService.Build(series.Select(s => s.Record), prepDate);
            if (prepDate.DayNumber - prev.Date.DayNumber > MaxStaleDays)
                return new(inst.Code, null, $"The newest daily record is {prev.Date:yyyy-MM-dd}, too old for {prepDate:yyyy-MM-dd}. Data is not up to date; no levels were made.");

            if (strict && prev.Date < PreviousWeekday(prepDate))
                return new(inst.Code, null, $"The newest daily record is {prev.Date:yyyy-MM-dd} but {PreviousWeekday(prepDate):yyyy-MM-dd} is expected. Its official close is not published yet (or it was a holiday). No levels were made.");

            // Provisional if the previous session or any day of the week it used is not an official record.
            var monday = PrepLevelService.MondayOf(prepDate);
            var weekStart = PrepLevelService.MondayOf(series.Where(s => s.Record.Date < monday).Max(s => s.Record.Date));
            var provisional = series.Any(s => (s.Record.Date == prev.Date || (s.Record.Date >= weekStart && s.Record.Date < monday)) && s.Origin != DailyOrigin.Official);

            var lines = new List<LevelLine>
            {
                new("PDH", "Previous high", lv.PDH), new("WP", "Weekly pivot", lv.WP), new("R1", "Resistance 1", lv.R1),
                new("TC", "Top pivot (TC)", lv.CPR.High), new("CPR", "Central pivot (P)", lv.CPR.Pivot), new("BC", "Bottom pivot (BC)", lv.CPR.Low),
                new("PDC", "Previous close", lv.PDC), new("PDL", "Previous low", lv.PDL), new("S1", "Support 1", lv.S1),
            }.OrderByDescending(l => l.Value).ToList();

            return new(inst.Code, new PrepPayload(inst.Code, inst.Name, prepDate, prev.Date, inst.OfficialDailySource, provisional,
                prev.High, prev.Low, prev.Close, week.High, week.Low, week.Close, lines), null);
        }
        catch (MissingDataException ex)
        {
            return new(inst.Code, null, ex.Message);
        }
    }

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static async Task SaveSnapshotAsync(MarketLensDb db, PrepPayload p, CancellationToken ct = default)
    {
        db.PrepSnapshots.Add(new PrepSnapshotRow
        {
            Instrument = p.Instrument, PrepDate = p.PrepDate, Provisional = p.Provisional,
            PayloadJson = JsonSerializer.Serialize(p, Json), CreatedUtc = DateTime.UtcNow,
        });
        await db.SaveChangesAsync(ct);
    }

    public static async Task<PrepPayload?> LatestSnapshotAsync(MarketLensDb db, string instrument, DateOnly prepDate, CancellationToken ct = default)
    {
        var row = await db.PrepSnapshots.Where(s => s.Instrument == instrument && s.PrepDate == prepDate)
            .OrderByDescending(s => s.CreatedUtc).FirstOrDefaultAsync(ct);
        return row is null ? null : JsonSerializer.Deserialize<PrepPayload>(row.PayloadJson, Json);
    }
}

public sealed record MorningReport(DateOnly PrepDate, IReadOnlyList<InstrumentPrep> Results, IReadOnlyList<string> Log)
{
    public bool AllOk => Results.All(r => r.Payload is not null);
}

public static class MorningJob
{
    /// <summary>
    /// 1) fetch NSE official closes up to yesterday, 2) refresh the current month's minute archive,
    /// 3) build and store the levels for each instrument. A failed step is reported, never hidden.
    /// </summary>
    public static async Task<MorningReport> RunAsync(MarketLensDb db, HttpClient http, DateOnly prepDate, string rawDir, CancellationToken ct = default)
    {
        var log = new List<string>();

        try
        {
            var last = await db.DailyBars.Where(d => d.Source == Sources.NseIndexClose).MaxAsync(d => (DateOnly?)d.TradingDate, ct);
            var from = last is null ? prepDate.AddDays(-10) : last.Value.AddDays(1);
            if (from <= prepDate.AddDays(-1))
            {
                var r = await NseBackfill.RunAsync(db, http, from, prepDate.AddDays(-1), log.Add, ct);
                log.Add($"NSE closes: saved {r.Saved}, already stored {r.AlreadyStored}, no file {r.NoFile}, failed {r.Failed}.");
            }
            else log.Add("NSE closes: already up to date.");
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.Add("NSE closes FAILED: " + ex.Message);
        }

        foreach (var inst in Instrument.All)
        {
            try
            {
                var month = new DateOnly(prepDate.Year, prepDate.Month, 1);
                var failed = await TechnovusSync.RunAsync(db, http, inst, month.AddMonths(prepDate.Day <= 3 ? -1 : 0), month,
                    Path.Combine(rawDir, "technovus", inst.Code),
                    (name, r) => log.Add(r is null ? name : $"{inst.Code} {name}: inserted {r.Inserted}, rejected {r.Rejected}" + (r.AlreadyImported ? " (already imported)" : "")), ct);
                if (failed > 0) log.Add($"{inst.Code}: {failed} archive file(s) failed to download.");
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.Add($"{inst.Code} archive FAILED: {ex.Message}");
            }
        }

        var results = new List<InstrumentPrep>();
        foreach (var inst in Instrument.All)
        {
            var prep = await PrepBuilder.BuildAsync(db, inst, prepDate, strict: true, ct: ct);
            if (prep.Payload is not null) await PrepBuilder.SaveSnapshotAsync(db, prep.Payload, ct);
            results.Add(prep);
        }
        return new MorningReport(prepDate, results, log);
    }
}
