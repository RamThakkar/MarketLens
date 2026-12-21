using MarketLens.Core;
using MarketLens.Data;
using Microsoft.EntityFrameworkCore;

namespace MarketLens.Api;

/// <summary>
/// Runs the morning job on weekdays from 08:45 IST. It retries every 10 minutes until it succeeds or 09:10 IST,
/// and does nothing if all three snapshots for today already exist (so a restart never repeats it).
/// </summary>
public sealed class MorningScheduler(IServiceScopeFactory scopes, IHttpClientFactory httpFactory, IConfiguration config, ILogger<MorningScheduler> log) : BackgroundService
{
    // Morning: levels for today. Evening: levels for the next trading day, once NSE has published today's official close.
    public static readonly TimeSpan MorningStart = new(8, 45, 0), MorningEnd = new(9, 10, 0);
    public static readonly TimeSpan EveningStart = new(17, 30, 0), EveningEnd = new(20, 0, 0);
    public static readonly TimeSpan Retry = TimeSpan.FromMinutes(10);
    private DateTime _nextTryUtc = DateTime.MinValue;

    /// <summary>The prep date to build now, or null when it is not a run window (weekends, or outside both windows).</summary>
    public static DateOnly? PrepDateFor(DateTime nowUtc)
    {
        var ist = nowUtc.AddHours(5.5);
        if (ist.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return null;
        var today = DateOnly.FromDateTime(ist);
        var t = ist.TimeOfDay;
        if (t >= MorningStart && t <= MorningEnd) return today;
        if (t >= EveningStart && t <= EveningEnd)
        {
            var next = today;
            do next = next.AddDays(1); while (next.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday);
            return next;
        }
        return null;
    }

    /// <summary>Pure decision, so it can be tested without waiting for a clock.</summary>
    public static bool ShouldRun(DateTime nowUtc, DateTime nextTryUtc, bool alreadyDone)
        => PrepDateFor(nowUtc) is not null && !alreadyDone && nowUtc >= nextTryUtc;

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try { await TickAsync(stop); }
            catch (Exception ex) when (ex is not OperationCanceledException) { log.LogError("Morning scheduler tick failed: {Type}", ex.GetType().Name); }
            await Task.Delay(TimeSpan.FromSeconds(30), stop).ContinueWith(_ => { });
        }
    }

    private async Task TickAsync(CancellationToken stop)
    {
        var now = DateTime.UtcNow;
        if (PrepDateFor(now) is not { } prep) return;
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MarketLensDb>();

        var done = await db.PrepSnapshots.Where(s => s.PrepDate == prep).Select(s => s.Instrument).Distinct().CountAsync(stop) >= Instrument.All.Count;
        if (!ShouldRun(now, _nextTryUtc, done)) return;
        _nextTryUtc = now + Retry;

        log.LogInformation("Prep job starting for {Date}", prep);
        var http = httpFactory.CreateClient("morning");
        var report = await MorningJob.RunAsync(db, http, prep, config["MARKETLENS_RAW_DIR"] ?? "data/raw", stop);
        foreach (var line in report.Log) log.LogInformation("prep: {Line}", line);
        foreach (var r in report.Results)
            if (r.Payload is null) log.LogWarning("prep: {Instrument} has no levels. {Problem}", r.Instrument, r.Problem);
        log.LogInformation("Prep job finished for {Date}; all instruments ok: {Ok}", prep, report.AllOk);
    }
}
