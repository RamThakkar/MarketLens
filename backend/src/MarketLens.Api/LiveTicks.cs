using System.Collections.Concurrent;
using System.Globalization;
using MarketLens.Core;

namespace MarketLens.Api;

/// <summary>The newest price and the minute candle that is still forming, per instrument. Fed by the WebSocket, read by the page stream.</summary>
public sealed class LiveTicks
{
    private sealed class State
    {
        public decimal Ltp; public DateTimeOffset At; public DateOnly Date; public int Idx = NoMinute;
        public decimal O, H, L, C; public long Version;
        public readonly SortedDictionary<int, (decimal O, decimal H, decimal L, decimal C)> Done = new();   // minutes of s.Date that have closed, built from ticks
        public readonly List<(long T, decimal P, bool Stamped)> Obs = new();   // recent distinct observations with their exchange time
    }
    private const int NoMinute = int.MinValue;
    // Index minutes count from 09:15 and run to 15:29. Gold and Crude Oil trade on MCX from 09:00 to about 23:30, so their window is wider.
    private static bool InSession(string code, int idx) => code is "GOLD" or "CRUDEOIL" ? idx is >= -15 and <= 899 : idx is >= 0 and <= 374;
    private readonly ConcurrentDictionary<string, State> _state = new();
    private long _version;
    public long Version => Interlocked.Read(ref _version);

    /// <summary>Records one tick. Only ticks inside the regular session (09:15 to 15:29 IST) change the forming candle.</summary>
    /// <param name="exchangeStamped">false when the exchange time was missing or far off and the server clock was used instead. Such a tick still moves the price shown, but it can never prove freshness.</param>
    public void OnTick(string code, decimal price, DateTimeOffset exchangeTime, bool exchangeStamped = true)
    {
        var s = _state.GetOrAdd(code, _ => new State());
        lock (s)
        {
            var ist = exchangeTime.ToOffset(CandleValidator.IstOffset);
            s.Ltp = price; s.At = exchangeTime;
            var ms = exchangeTime.ToUnixTimeMilliseconds();
            if (s.Obs.Count == 0 || s.Obs[^1].T != ms || s.Obs[^1].P != price)   // the same stamp and price again is a repeat, not a new observation
            {
                s.Obs.Add((ms, price, exchangeStamped));
                if (s.Obs.Count > 1500) s.Obs.RemoveRange(0, s.Obs.Count - 1000);
            }
            var idx = (int)(ist.TimeOfDay.TotalMinutes - (9 * 60 + 15));
            if (InSession(code, idx))
            {
                var date = DateOnly.FromDateTime(ist.DateTime);
                if (date != s.Date) s.Done.Clear();
                if (date != s.Date || idx != s.Idx)
                {
                    if (date == s.Date && s.Idx != NoMinute) s.Done[s.Idx] = (s.O, s.H, s.L, s.C);   // the minute that just closed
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

    /// <summary>The pre-open and opening observations of <paramref name="date"/> (09:00 to 09:16 IST by exchange time), oldest first, for the settled-price check.</summary>
    public List<(long T, decimal P, bool Stamped)> Observations(string code, DateOnly date)
    {
        if (!_state.TryGetValue(code, out var s)) return [];
        lock (s)
            return s.Obs.Where(o =>
            {
                var ist = DateTimeOffset.FromUnixTimeMilliseconds(o.T).ToOffset(CandleValidator.IstOffset);
                return DateOnly.FromDateTime(ist.DateTime) == date && ist.TimeOfDay >= new TimeSpan(9, 0, 0) && ist.TimeOfDay < new TimeSpan(9, 16, 0);
            }).TakeLast(400).ToList();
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
                var m = s.Idx != NoMinute ? $",\"date\":\"{s.Date:yyyy-MM-dd}\",\"m\":[{s.Idx},{N(s.O)},{N(s.H)},{N(s.L)},{N(s.C)}]" : "";
                parts.Add($"{{\"i\":\"{code}\",\"ltp\":{N(s.Ltp)},\"ts\":{s.At.ToUnixTimeMilliseconds()},\"st\":{(s.Obs.Count > 0 && s.Obs[^1].Stamped ? 1 : 0)}{m}}}");
            }
        }
        return parts.Count == 0 ? null : "[" + string.Join(",", parts) + "]";
    }
}
