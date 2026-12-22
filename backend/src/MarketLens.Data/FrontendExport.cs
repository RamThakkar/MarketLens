using System.Globalization;
using MarketLens.Core;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Data;

/// <summary>The JSON the page reads: daily rows (flag = DailyOrigin) and recent sessions of minute candles [index from 09:15, o, h, l, c].</summary>
public static class FrontendExport
{
    public static readonly DateOnly FirstDay = new(2025, 12, 1);
    public const int KeepSessions = 25;

    /// <param name="before">null = the latest data. Otherwise only days before this date, with 400 days of daily history
    /// and the 25 sessions before it, so any past prep date can be rebuilt exactly as it looked that morning.</param>
    public static async Task<string> BuildJsonAsync(MarketLensDb db, Instrument inst, DateOnly? before = null, CancellationToken ct = default)
    {
        static string N(decimal d) => d.ToString("0.00", CultureInfo.InvariantCulture);

        var from = before is null ? FirstDay : before.Value.AddDays(-400);
        var days = (await DailySeries.BuildAsync(db, inst, from, ct)).Where(d => before is null || d.Record.Date < before).ToList();
        var dayJson = days.Select(d => $"[\"{d.Record.Date:yyyy-MM-dd}\",{N(d.Record.Open)},{N(d.Record.High)},{N(d.Record.Low)},{N(d.Record.Close)},{(int)d.Origin}]");

        // Only the newest ~60 calendar days of candles are read, then the last KeepSessions sessions kept.
        var cutoffUtc = before is null ? DateTime.MaxValue : new DateTimeOffset(before.Value.ToDateTime(TimeOnly.MinValue), CandleValidator.IstOffset).UtcDateTime;
        var newest = await db.Candles1m.Where(x => x.Instrument == inst.Code && (x.Source == Sources.TechnovusMinute || x.Source == Sources.AngelOneMinute) && x.StartUtc < cutoffUtc)
            .MaxAsync(x => (DateTime?)x.StartUtc, ct);
        var minuteJson = new List<string>();
        if (newest is not null)
        {
            var since = newest.Value.AddDays(-60);
            var rows = await db.Candles1m.Where(x => x.Instrument == inst.Code && (x.Source == Sources.TechnovusMinute || x.Source == Sources.AngelOneMinute) && x.StartUtc >= since && x.StartUtc < cutoffUtc)
                .ToListAsync(ct);
            rows = CandleMerge.OnePerMinute(rows);
            foreach (var g in rows.GroupBy(x => DateOnly.FromDateTime(x.StartUtc.AddHours(5.5))).OrderBy(g => g.Key).TakeLast(KeepSessions))
            {
                var cells = g.Select(x =>
                {
                    var idx = (int)(x.StartUtc.AddHours(5.5).TimeOfDay.TotalMinutes - (9 * 60 + 15));
                    return $"[{idx},{N(x.Open)},{N(x.High)},{N(x.Low)},{N(x.Close)}]";
                });
                minuteJson.Add($"\"{g.Key:yyyy-MM-dd}\":[{string.Join(",", cells)}]");
            }
        }

        return $"{{\"instrument\":\"{inst.Code}\",\"name\":\"{inst.Name}\",\"dailySource\":\"{inst.OfficialDailySource}\"," +
               $"\"day\":[{string.Join(",", dayJson)}],\"min\":{{{string.Join(",", minuteJson)}}}}}";
    }

    /// <summary>One session's completed minutes as [index,o,h,l,c], one row per minute (Angel One first). Used by the live chart.</summary>
    public static async Task<string> BuildSessionJsonAsync(MarketLensDb db, Instrument inst, DateOnly day, CancellationToken ct = default,
        IEnumerable<(int Idx, decimal O, decimal H, decimal L, decimal C)>? fill = null)
    {
        static string N(decimal d) => d.ToString("0.00", CultureInfo.InvariantCulture);
        var start = new DateTimeOffset(day.ToDateTime(TimeOnly.MinValue), CandleValidator.IstOffset).UtcDateTime;
        var rows = CandleMerge.OnePerMinute(await db.Candles1m
            .Where(x => x.Instrument == inst.Code && x.StartUtc >= start && x.StartUtc < start.AddDays(1)).ToListAsync(ct));
        var cells = rows.ToDictionary(x => (int)(x.StartUtc.AddHours(5.5).TimeOfDay.TotalMinutes - (9 * 60 + 15)),
            x => $"[{(int)(x.StartUtc.AddHours(5.5).TimeOfDay.TotalMinutes - (9 * 60 + 15))},{N(x.Open)},{N(x.High)},{N(x.Low)},{N(x.Close)}]");
        // A minute stored by nobody yet (the data feed was refused for a moment) is filled from the live ticks, so the chart has no hole.
        foreach (var f in fill ?? []) cells.TryAdd(f.Idx, $"[{f.Idx},{N(f.O)},{N(f.H)},{N(f.L)},{N(f.C)}]");
        return $"{{\"instrument\":\"{inst.Code}\",\"date\":\"{day:yyyy-MM-dd}\",\"min\":[{string.Join(",", cells.OrderBy(k => k.Key).Select(k => k.Value))}]}}";
    }
}
