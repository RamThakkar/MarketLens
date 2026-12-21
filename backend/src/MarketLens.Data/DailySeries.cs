using MarketLens.Core;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Data;

/// <summary>How a daily row was obtained. Anything other than Official must be shown to the user as provisional.</summary>
public enum DailyOrigin
{
    /// <summary>An official record (NSE file, or BSE values you entered).</summary>
    Official = 0,
    /// <summary>No official record: high, low and close come from the minute candles. The last minute is not the official close.</summary>
    FromMinutes = 1,
    /// <summary>High and low come from the minute candles; the close is one you typed in.</summary>
    FromMinutesManualClose = 2,
}

public sealed record SeriesDay(DailyRecord Record, DailyOrigin Origin);

public static class DailySeries
{
    /// <summary>
    /// Daily rows from <paramref name="from"/> on. An official record always wins. A day with minute candles but no
    /// official record is derived from them, and the origin says so. Days with neither are simply absent.
    /// </summary>
    public static async Task<List<SeriesDay>> BuildAsync(MarketLensDb db, Instrument inst, DateOnly from, CancellationToken ct = default)
    {
        // Official source first. For an instrument NSE does not publish (Sensex), Angel One's daily candle fills the days that have no typed-in record.
        var sources = inst.NseIndexName is null ? new[] { inst.OfficialDailySource, Sources.AngelOneDaily } : new[] { inst.OfficialDailySource };
        var dailyRows = await db.DailyBars
            .Where(d => d.Instrument == inst.Code && sources.Contains(d.Source) && d.Status == DailyStatus.Final && d.TradingDate >= from)
            .ToListAsync(ct);
        var official = dailyRows.GroupBy(d => d.TradingDate)
            .Select(g => g.OrderBy(d => Array.IndexOf(sources, d.Source)).First())
            .OrderBy(d => d.TradingDate)
            .ToDictionary(d => d.TradingDate, d => new DailyRecord(d.TradingDate, d.Open, d.High, d.Low, d.Close));

        var fromUtc = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), CandleValidator.IstOffset).UtcDateTime;
        var minuteDays = await db.Database.SqlQuery<DateOnly>(
            $"""SELECT DISTINCT (("StartUtc" AT TIME ZONE 'Asia/Kolkata')::date) AS "Value" FROM candle_1m WHERE "Instrument" = {inst.Code} AND "Source" IN ({Sources.TechnovusMinute}, {Sources.AngelOneMinute}) AND "StartUtc" >= {fromUtc}""")
            .ToListAsync(ct);

        var manual = await db.ManualCloses.Where(m => m.Instrument == inst.Code && m.TradingDate >= from)
            .ToDictionaryAsync(m => m.TradingDate, m => m.Close, ct);

        var result = official.Values.Select(r => new SeriesDay(r, DailyOrigin.Official)).ToList();
        foreach (var day in minuteDays.Where(d => !official.ContainsKey(d)))
        {
            var start = new DateTimeOffset(day.ToDateTime(TimeOnly.MinValue), CandleValidator.IstOffset).UtcDateTime;
            var rows = await db.Candles1m
                .Where(x => x.Instrument == inst.Code && x.StartUtc >= start && x.StartUtc < start.AddDays(1))
                .ToListAsync(ct);
            rows = CandleMerge.OnePerMinute(rows);
            if (rows.Count == 0) continue;
            var close = rows[^1].Close;
            var origin = DailyOrigin.FromMinutes;
            if (manual.TryGetValue(day, out var m)) { close = m; origin = DailyOrigin.FromMinutesManualClose; }
            var high = Math.Max(rows.Max(x => x.High), close);   // a typed-in official close can never lie outside the range
            var low = Math.Min(rows.Min(x => x.Low), close);
            result.Add(new SeriesDay(new DailyRecord(day, rows[0].Open, high, low, close), origin));
        }
        return result.OrderBy(d => d.Record.Date).ToList();
    }
}
