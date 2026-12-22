using MarketLens.AngelOne;
using MarketLens.Core;
using MarketLens.Data;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Api;

/// <summary>
/// During the NSE session (09:15 to 15:45 IST, weekdays) pulls the minutes that have COMPLETED from Angel One about every
/// 30 seconds and stores them as ANGELONE_1MIN. A minute is never stored while it is still forming, so a stored candle is final.
/// Does nothing when Angel One is not configured. Storing is idempotent: a minute already stored is skipped.
/// </summary>
public sealed class LiveCandleSync(IServiceScopeFactory scopes, QuoteService quotes, ILogger<LiveCandleSync> log) : BackgroundService
{
    public static bool InSession(DateTime nowUtc)
    {
        var ist = nowUtc.AddHours(5.5);
        if (ist.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return false;
        var t = ist.TimeOfDay;
        return t >= new TimeSpan(9, 15, 0) && t <= new TimeSpan(15, 45, 0);
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (!quotes.Configured) { log.LogInformation("Live candle sync is off: Angel One is not configured."); return; }
        while (!stop.IsCancellationRequested)
        {
            var wait = TimeSpan.FromSeconds(60);   // Angel One refuses (HTTP 403) when asked too often, so one gentle pass a minute
            try
            {
                if (InSession(DateTime.UtcNow)) await SyncAsync(stop);
            }
            catch (AngelOneException ex)
            {
                log.LogWarning("Live candle sync failed (transient: {T}): {Why}", ex.Transient, Short(ex.Message));
                wait = TimeSpan.FromSeconds(ex.Transient ? 60 : 120);   // back off a little after a refusal
            }
            catch (Exception ex) when (ex is not OperationCanceledException) { log.LogError("Live candle sync failed: {Type}", ex.GetType().Name); }
            try { await Task.Delay(wait, stop); } catch (OperationCanceledException) { }
        }
    }

    /// <summary>Clock time in IST with Kind = Unspecified (a DateTimeOffset with a +05:30 offset refuses Kind Utc).</summary>
    public static DateTime IstClock(DateTime nowUtc) => DateTime.SpecifyKind(nowUtc.AddHours(5.5), DateTimeKind.Unspecified);

    private static string Short(string m) => m.Length <= 120 ? m : m[..120];

    private async Task SyncAsync(CancellationToken stop)
    {
        var client = await quotes.ClientAsync(stop);
        var nowIst = IstClock(DateTime.UtcNow);
        var minuteStartIst = new DateTime(nowIst.Year, nowIst.Month, nowIst.Day, nowIst.Hour, nowIst.Minute, 0);
        var todayOpenIst = nowIst.Date.AddHours(9).AddMinutes(15);
        var todayOpenUtc = new DateTimeOffset(todayOpenIst, CandleValidator.IstOffset).UtcDateTime;

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MarketLensDb>();
        AngelOneException? firstFailure = null;
        foreach (var inst in Instrument.All)
        {
          try
          {
            await Task.Delay(TimeSpan.FromSeconds(2), stop);   // space the requests out
            var last = await db.Candles1m.Where(c => c.Instrument == inst.Code && c.Source == Sources.AngelOneMinute && c.StartUtc >= todayOpenUtc)
                .MaxAsync(c => (DateTime?)c.StartUtc, stop);
            // Re-read from a few minutes back; minutes already stored are skipped, so this only closes small gaps.
            var from = last is null ? todayOpenIst : IstClock(DateTime.SpecifyKind(last.Value, DateTimeKind.Utc)).AddMinutes(-3);
            if (from < todayOpenIst) from = todayOpenIst;
            if (minuteStartIst <= from) continue;   // nothing can have completed yet (first minute of the session)
            var r = await client.GetCandlesAsync(inst.Exchange, inst.AngelOneToken, AngelInterval.OneMinute, from, minuteStartIst, stop);
            var done = r.Candles.Where(c => CandleValidator.ToIst(c.Start).DateTime < minuteStartIst)
                .Select(c => new Candle1m(c.Start, c.Open, c.High, c.Low, c.Close, c.Volume)).ToList();
            if (done.Count == 0) continue;
            var res = await new CandleImporter(db).StoreCandlesAsync(inst.Code, Sources.AngelOneMinute, done, stop);
            await db.SaveChangesAsync(stop);
            if (res.Inserted > 0) log.LogInformation("Live candles {Inst}: {N} new minute(s)", inst.Code, res.Inserted);
          }
          catch (AngelOneException ex) { firstFailure ??= ex; log.LogWarning("Live candles {Inst} failed: {Why}", inst.Code, Short(ex.Message)); }   // the others still get their turn
        }
        if (firstFailure is not null) throw firstFailure;
    }
}
