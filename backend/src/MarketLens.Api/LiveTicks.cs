using System.Collections.Concurrent;
using System.Globalization;
using MarketLens.Core;

namespace MarketLens.Api;

/// <summary>The newest price and the minute candle that is still forming, per instrument. Fed by the WebSocket, read by the page stream.</summary>
public sealed class LiveTicks
{
    private sealed class State
    {
        public decimal Ltp; public DateTimeOffset At; public DateOnly Date; public int Idx = -1;
        public decimal O, H, L, C; public long Version;
        public readonly SortedDictionary<int, (decimal O, decimal H, decimal L, decimal C)> Done = new();   // minutes of s.Date that have closed, built from ticks
    }
    private readonly ConcurrentDictionary<string, State> _state = new();
    private long _version;
    public long Version => Interlocked.Read(ref _version);

    /// <summary>Records one tick. Only ticks inside the regular session (09:15 to 15:29 IST) change the forming candle.</summary>
    public void OnTick(string code, decimal price, DateTimeOffset exchangeTime)
    {
        var s = _state.GetOrAdd(code, _ => new State());
        lock (s)
        {
            var ist = exchangeTime.ToOffset(CandleValidator.IstOffset);
            s.Ltp = price; s.At = exchangeTime;
            var idx = (int)(ist.TimeOfDay.TotalMinutes - (9 * 60 + 15));
            if (idx >= 0 && idx <= 374)
            {
                var date = DateOnly.FromDateTime(ist.DateTime);
                if (date != s.Date) s.Done.Clear();
                if (date != s.Date || idx != s.Idx)
                {
                    if (date == s.Date && s.Idx >= 0) s.Done[s.Idx] = (s.O, s.H, s.L, s.C);   // the minute that just closed
                    s.Date = date; s.Idx = idx; s.O = s.H = s.L = s.C = price;
                }
                else { s.H = Math.Max(s.H, price); s.L = Math.Min(s.L, price); s.C = price; }
            }
            s.Version = Interlocked.Increment(ref _version);
        }
    }

    /// <summary>Minutes of <paramref name="date"/> that closed while the feed was running, built from ticks. Display only: never stored as data.</summary>
    public List<(int Idx, decimal O, decimal H, decimal L, decimal C)> ClosedMinutes(string code, DateOnly date)
    {
        if (!_state.TryGetValue(code, out var s)) return [];
        lock (s) return s.Date == date ? s.Done.Select(kv => (kv.Key, kv.Value.O, kv.Value.H, kv.Value.L, kv.Value.C)).ToList() : [];
    }

    /// <summary>JSON for every instrument that changed since <paramref name="since"/>; null when nothing did.</summary>
    public string? Changes(long since)
    {
        var parts = new List<string>();
        foreach (var (code, s) in _state)
        {
            lock (s)
            {
                if (s.Version <= since) continue;
                static string N(decimal d) => d.ToString("0.00", CultureInfo.InvariantCulture);
                var m = s.Idx >= 0 ? $",\"date\":\"{s.Date:yyyy-MM-dd}\",\"m\":[{s.Idx},{N(s.O)},{N(s.H)},{N(s.L)},{N(s.C)}]" : "";
                parts.Add($"{{\"i\":\"{code}\",\"ltp\":{N(s.Ltp)},\"ts\":{s.At.ToUnixTimeMilliseconds()}{m}}}");
            }
        }
        return parts.Count == 0 ? null : "[" + string.Join(",", parts) + "]";
    }
}
