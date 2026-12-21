namespace MarketLens.Core;

/// <summary>One-minute candle. Time is the START of the minute, as an absolute instant (UTC).</summary>
public sealed record Candle1m(DateTimeOffset StartUtc, decimal Open, decimal High, decimal Low, decimal Close, long? Volume);

public enum IssueKind
{
    InvalidOhlc,
    NonPositivePrice,
    OutsideSession,
    DuplicateTimestamp,
    EpochMismatch,
    IncompleteSession,
    UnparsableRow,
}

public sealed record DataIssue(IssueKind Kind, string Where, string Detail);

public sealed record SessionSummary(DateOnly Date, int Candles, int Missing, bool Complete);

public sealed record ValidationReport(
    IReadOnlyList<Candle1m> Accepted,
    IReadOnlyList<DataIssue> Issues,
    IReadOnlyList<SessionSummary> Sessions);

/// <summary>
/// Checks one-minute index candles. Nothing is repaired or invented: a bad row is rejected and reported,
/// a missing minute is reported, and a session without the full 375 minutes is flagged incomplete.
/// NSE equity session: 09:15 to 15:30 IST, so the last minute candle starts at 15:29 (375 candles).
/// </summary>
public static class CandleValidator
{
    public static readonly TimeSpan IstOffset = TimeSpan.FromHours(5.5);
    public static readonly TimeOnly SessionStart = new(9, 15);
    public static readonly TimeOnly LastMinute = new(15, 29);
    public const int ExpectedMinutes = 375;

    public static DateTimeOffset ToIst(DateTimeOffset utc) => utc.ToOffset(IstOffset);

    public static ValidationReport Validate(IEnumerable<Candle1m> candles)
    {
        var accepted = new List<Candle1m>();
        var issues = new List<DataIssue>();
        var seen = new HashSet<DateTimeOffset>();

        foreach (var c in candles)
        {
            var ist = ToIst(c.StartUtc);
            var where = ist.ToString("yyyy-MM-dd HH:mm");

            if (c.Open <= 0 || c.High <= 0 || c.Low <= 0 || c.Close <= 0)
            {
                issues.Add(new(IssueKind.NonPositivePrice, where, "A price is zero or negative."));
                continue;
            }
            if (c.Low > c.High || c.Open < c.Low || c.Open > c.High || c.Close < c.Low || c.Close > c.High)
            {
                issues.Add(new(IssueKind.InvalidOhlc, where,
                    $"O {c.Open} H {c.High} L {c.Low} C {c.Close} is not a valid candle."));
                continue;
            }
            var t = TimeOnly.FromDateTime(ist.DateTime);
            if (t < SessionStart || t > LastMinute)
            {
                issues.Add(new(IssueKind.OutsideSession, where, "Candle starts outside 09:15-15:29 IST."));
                continue;
            }
            if (!seen.Add(c.StartUtc))
            {
                issues.Add(new(IssueKind.DuplicateTimestamp, where, "Duplicate candle time. The first one was kept."));
                continue;
            }
            accepted.Add(c);
        }

        var sessions = new List<SessionSummary>();
        foreach (var day in accepted.GroupBy(c => DateOnly.FromDateTime(ToIst(c.StartUtc).DateTime)).OrderBy(g => g.Key))
        {
            var missing = ExpectedMinutes - day.Count();
            var complete = missing == 0;
            sessions.Add(new(day.Key, day.Count(), missing, complete));
            if (!complete)
                issues.Add(new(IssueKind.IncompleteSession, day.Key.ToString("yyyy-MM-dd"),
                    $"{day.Count()} of {ExpectedMinutes} minutes present ({missing} missing)."));
        }

        return new(accepted.OrderBy(c => c.StartUtc).ToList(), issues, sessions);
    }
}
