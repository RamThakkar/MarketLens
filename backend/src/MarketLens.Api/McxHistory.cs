using System.Globalization;
using MarketLens.AngelOne;
using MarketLens.Core;

namespace MarketLens.Api;

/// <summary>
/// Gold and Crude Oil history read straight from Angel One for the contract that is trading now: daily candles for about a year and
/// one-minute candles for the last ten days. Nothing is stored. The page gets it in the same shape as the index data
/// (minute index counted from 09:15 IST, so the MCX opening at 09:00 is -15). Cached briefly so many open pages cost Angel One one request.
/// </summary>
public sealed class McxHistory(QuoteService quotes, CommodityService commodities, ILogger<McxHistory> log)
{
    private sealed record Entry(string Json, DateTimeOffset At);
    private readonly Dictionary<string, Entry> _cache = new();
    private readonly Dictionary<string, (string Day, DateTimeOffset At)> _daily = new();
    private readonly SemaphoreSlim _gate = new(1, 1);
    private static readonly TimeSpan MinuteTtl = TimeSpan.FromSeconds(20), DailyTtl = TimeSpan.FromMinutes(30);

    public async Task<string?> GetAsync(string code, CancellationToken ct)
    {
        var contract = (await commodities.GetAsync(ct)).FirstOrDefault(c => c.Code == code);
        if (contract is null) return null;
        await _gate.WaitAsync(ct);
        try
        {
            if (_cache.TryGetValue(code, out var e) && DateTimeOffset.UtcNow - e.At < MinuteTtl) return e.Json;
            var client = await quotes.ClientAsync(ct);
            var fetcher = new AngelHistoryFetcher(client);
            var nowIst = DateTime.UtcNow.AddHours(5.5);

            if (!_daily.TryGetValue(code, out var d) || DateTimeOffset.UtcNow - d.At > DailyTtl)
            {
                var days = await fetcher.FetchAsync("MCX", contract.Token, AngelInterval.OneDay, nowIst.Date.AddDays(-400), nowIst, ct: ct);
                if (days.Candles.Count == 0) { log.LogWarning("MCX {Code}: no daily candles returned.", code); return null; }
                var rows = days.Candles.OrderBy(c => c.Start).Select(c =>
                    $"[\"{c.Start.ToOffset(CandleValidator.IstOffset):yyyy-MM-dd}\",{N(c.Open)},{N(c.High)},{N(c.Low)},{N(c.Close)},0]");
                d = ("[" + string.Join(",", rows) + "]", DateTimeOffset.UtcNow);
                _daily[code] = d;
            }

            var mins = await fetcher.FetchAsync("MCX", contract.Token, AngelInterval.OneMinute, nowIst.Date.AddDays(-10), nowIst, ct: ct);
            var sessions = mins.Candles
                .Select(c => (Ist: c.Start.ToOffset(CandleValidator.IstOffset), C: c))
                .Where(x => x.Ist.TimeOfDay >= new TimeSpan(9, 0, 0))
                .GroupBy(x => DateOnly.FromDateTime(x.Ist.DateTime)).OrderBy(g => g.Key).TakeLast(7)
                .Select(g => $"\"{g.Key:yyyy-MM-dd}\":[" + string.Join(",", g.OrderBy(x => x.Ist).Select(x =>
                {
                    var idx = (int)(x.Ist.TimeOfDay.TotalMinutes - (9 * 60 + 15));
                    return $"[{idx},{N(x.C.Open)},{N(x.C.High)},{N(x.C.Low)},{N(x.C.Close)}]";
                })) + "]");
            var json = $"{{\"instrument\":\"{code}\",\"contract\":\"{contract.Symbol}\",\"day\":{d.Day},\"min\":{{{string.Join(",", sessions)}}}}}";
            _cache[code] = new Entry(json, DateTimeOffset.UtcNow);
            return json;
        }
        finally { _gate.Release(); }
    }

    private static string N(decimal v) => v.ToString("0.00", CultureInfo.InvariantCulture);
}
