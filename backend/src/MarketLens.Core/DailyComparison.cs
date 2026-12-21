namespace MarketLens.Core;

public enum DailyField { Open, High, Low, Close }

public sealed record DailyDifference(DateOnly Date, DailyField Field, decimal Reference, decimal Other)
{
    public decimal Delta => Other - Reference;
}

public sealed record DailyComparisonResult(
    IReadOnlyList<DailyDifference> Differences,
    IReadOnlyList<DateOnly> MissingInOther,
    IReadOnlyList<DateOnly> MissingInReference,
    int Matched);

/// <summary>
/// Compares a second source against the official records. It only reports. It never changes either side,
/// so a disagreement stays visible instead of being averaged or overwritten.
/// </summary>
public static class DailyComparison
{
    public static DailyComparisonResult Compare(IEnumerable<DailyRecord> reference, IEnumerable<DailyRecord> other, decimal tolerance = 0.01m)
    {
        var refs = reference.ToDictionary(r => r.Date);
        var oth = other.GroupBy(r => r.Date).ToDictionary(g => g.Key, g => g.First());
        var diffs = new List<DailyDifference>();
        var matched = 0;

        foreach (var (date, r) in refs.OrderBy(k => k.Key))
        {
            if (!oth.TryGetValue(date, out var o)) continue;
            var before = diffs.Count;
            Check(diffs, date, DailyField.Open, r.Open, o.Open, tolerance);
            Check(diffs, date, DailyField.High, r.High, o.High, tolerance);
            Check(diffs, date, DailyField.Low, r.Low, o.Low, tolerance);
            Check(diffs, date, DailyField.Close, r.Close, o.Close, tolerance);
            if (diffs.Count == before) matched++;
        }
        return new(diffs,
            refs.Keys.Where(d => !oth.ContainsKey(d)).OrderBy(d => d).ToList(),
            oth.Keys.Where(d => !refs.ContainsKey(d)).OrderBy(d => d).ToList(),
            matched);
    }

    private static void Check(List<DailyDifference> into, DateOnly date, DailyField f, decimal reference, decimal other, decimal tol)
    {
        if (Math.Abs(other - reference) > tol) into.Add(new(date, f, reference, other));
    }
}
