namespace MarketLens.AngelOne;

public sealed record FailedRange(DateTime FromIst, DateTime ToIst, string Reason);

/// <summary>Everything that was fetched, plus every range that could NOT be fetched. Callers must look at Failed.</summary>
public sealed record FetchOutcome(IReadOnlyList<AngelCandle> Candles, IReadOnlyList<FailedRange> Failed, int Chunks, int EmptyChunks, int SkippedRows)
{
    public bool Complete => Failed.Count == 0;
}

/// <summary>
/// Walks a date range in API-sized chunks. A transient failure is retried with backoff. A chunk that still fails is
/// reported in Failed and the walk continues, so one bad range cannot hide the others and nothing is skipped silently.
/// An empty answer (holiday, no data) is counted separately from an error.
/// </summary>
public sealed class AngelHistoryFetcher(AngelOneClient client, Func<TimeSpan, CancellationToken, Task>? delay = null)
{
    private readonly Func<TimeSpan, CancellationToken, Task> _delay = delay ?? ((t, ct) => Task.Delay(t, ct));
    public const int MaxAttempts = 4;

    public async Task<FetchOutcome> FetchAsync(string exchange, string symbolToken, string interval,
        DateTime fromIst, DateTime toIst, int? maxDays = null, CancellationToken ct = default)
    {
        if (toIst <= fromIst) throw new ArgumentException("The end of the range must be after its start.");
        var span = TimeSpan.FromDays(maxDays ?? AngelInterval.DefaultMaxDays(interval));
        var byTime = new Dictionary<DateTimeOffset, AngelCandle>();
        var failed = new List<FailedRange>();
        int chunks = 0, empty = 0, skipped = 0;

        for (var start = fromIst; start < toIst; )
        {
            var end = start + span < toIst ? start + span : toIst;
            chunks++;
            var done = false;
            string reason = "";

            for (var attempt = 1; attempt <= MaxAttempts && !done; attempt++)
            {
                try
                {
                    var r = await client.GetCandlesAsync(exchange, symbolToken, interval, start, end, ct);
                    if (r.Kind == AngelResultKind.Empty) empty++;
                    skipped += r.SkippedRows;
                    foreach (var c in r.Candles) byTime.TryAdd(c.Start, c);   // chunk edges can overlap by one candle
                    done = true;
                }
                catch (AngelOneException ex)
                {
                    reason = ex.Message;
                    if (!ex.Transient || attempt == MaxAttempts) break;
                    await _delay(TimeSpan.FromSeconds(ex.Message.StartsWith("HTTP 403") ? 10 * attempt : Math.Pow(2, attempt - 1)), ct);   // a 403 is usually a rate limit: wait 10, 20, 30 s
                }
            }
            if (!done) failed.Add(new FailedRange(start, end, reason));
            start = end;
        }

        return new FetchOutcome(byTime.Values.OrderBy(c => c.Start).ToList(), failed, chunks, empty, skipped);
    }
}
