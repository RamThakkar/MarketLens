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
    public static readonly TimeSpan Start = new(8, 45, 0), GiveUp = new(9, 10, 0), Retry = TimeSpan.FromMinutes(10);
    private DateTime _nextTryUtc = DateTime.MinValue;

    /// <summary>Pure decision, so it can be tested without waiting for a clock.</summary>
    public static bool ShouldRun(DateTime nowUtc, DateTime nextTryUtc, bool alreadyDone)
    {
        var ist = nowUtc.AddHours(5.5);
        if (ist.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return false;
        if (ist.TimeOfDay < Start || ist.TimeOfDay > GiveUp) return false;
        return !alreadyDone && nowUtc >= nextTryUtc;
    }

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
        var today = DateOnly.FromDateTime(now.AddHours(5.5));
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MarketLensDb>();

        var done = await db.PrepSnapshots.Where(s => s.PrepDate == today).Select(s => s.Instrument).Distinct().CountAsync(stop) >= Instrument.All.Count;
        if (!ShouldRun(now, _nextTryUtc, done)) return;
        _nextTryUtc = now + Retry;

        log.LogInformation("Morning job starting for {Date}", today);
        var http = httpFactory.CreateClient("morning");
        var report = await MorningJob.RunAsync(db, http, today, config["MARKETLENS_RAW_DIR"] ?? "data/raw", stop);
        foreach (var line in report.Log) log.LogInformation("morning: {Line}", line);
        foreach (var r in report.Results)
            if (r.Payload is null) log.LogWarning("morning: {Instrument} has no levels. {Problem}", r.Instrument, r.Problem);
        log.LogInformation("Morning job finished for {Date}; all instruments ok: {Ok}", today, report.AllOk);
    }
}
