using MarketLens.Core;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Data;

public sealed record NseBackfillResult(int Saved, int AlreadyStored, int NoFile, int Failed);

public static class NseBackfill
{
    /// <summary>
    /// One NSE file covers every NSE index, so it is downloaded once per date and parsed per instrument.
    /// A range skips weekends; a single date is always tried (Budget and Muhurat sessions fall on weekends).
    /// </summary>
    public static async Task<NseBackfillResult> RunAsync(MarketLensDb db, HttpClient http, DateOnly from, DateOnly to,
        Action<string>? log = null, CancellationToken ct = default)
    {
        var targets = Instrument.All.Where(i => i.NseIndexName is not null).ToList();
        var store = new DailyStore(db);
        var client = new NseCloseClient(http);
        int saved = 0, existing = 0, none = 0, failed = 0;
        // A restarted load must not download thousands of files it already has: skip a day once every NSE instrument has it.
        var codes = targets.Select(t => t.Code).ToList();
        var have = (await db.DailyBars.Where(b => b.Source == Sources.NseIndexClose && b.TradingDate >= from && b.TradingDate <= to && codes.Contains(b.Instrument))
                .Select(b => new { b.TradingDate, b.Instrument }).ToListAsync(ct))
            .GroupBy(b => b.TradingDate).Where(g => g.Select(x => x.Instrument).Distinct().Count() == codes.Count).Select(g => g.Key).ToHashSet();
        for (var d = from; d <= to; d = d.AddDays(1))
        {
            if (to > from && d.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) continue;
            if (to > from && have.Contains(d)) { existing += targets.Count; continue; }
            var file = await client.FetchFileAsync(d, ct);
            foreach (var inst in targets)
            {
                var res = NseCloseClient.Extract(file, d, inst);
                switch (res.Outcome)
                {
                    case NseFetchOutcome.Found:
                        if (await store.SaveFinalAsync(inst.Code, res.Record!, Sources.NseIndexClose, ct)) saved++; else existing++;
                        if (res.Detail is not null) log?.Invoke($"{d:yyyy-MM-dd} {inst.Code}: note: {res.Detail}");
                        break;
                    case NseFetchOutcome.NoFile:
                        none++; if (inst == targets[0]) log?.Invoke($"{d:yyyy-MM-dd}: no file ({res.Detail})"); break;
                    default:
                        failed++; log?.Invoke($"{d:yyyy-MM-dd} {inst.Code}: FAILED {res.Detail}"); break;
                }
            }
            if (to > from) await Task.Delay(400, ct);
        }
        return new(saved, existing, none, failed);
    }
}
