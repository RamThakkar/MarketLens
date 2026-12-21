namespace MarketLens.Core;

/// <summary>A final, official daily record. Sessions that are provisional must not reach this type.</summary>
public sealed record DailyRecord(DateOnly Date, decimal Open, decimal High, decimal Low, decimal Close);

public sealed class MissingDataException(string message) : Exception(message);

/// <summary>
/// Builds the morning level set for a preparation date from FINAL daily records only.
/// Mirrors calc() in frontend/engine.js: the preparation day and everything after it is excluded,
/// and the weekly reference is the last week that is entirely before the preparation week.
/// </summary>
public static class PrepLevelService
{
    public static DateOnly MondayOf(DateOnly day)
        => day.AddDays(-(((int)day.DayOfWeek + 6) % 7));

    public static (DailyRecord PreviousSession, OhlcPeriod PreviousWeek, Levels Levels)
        Build(IEnumerable<DailyRecord> finalRecords, DateOnly prepDate)
    {
        var before = finalRecords.Where(r => r.Date < prepDate).OrderBy(r => r.Date).ToList();
        if (before.Count == 0)
            throw new MissingDataException($"No final daily record exists before {prepDate:yyyy-MM-dd}.");

        var previous = before[^1];

        var thisMonday = MondayOf(prepDate);
        var weeks = before
            .Where(r => MondayOf(r.Date) < thisMonday)
            .GroupBy(r => MondayOf(r.Date))
            .OrderBy(g => g.Key)
            .ToList();
        if (weeks.Count == 0)
            throw new MissingDataException($"No completed week exists before {prepDate:yyyy-MM-dd}.");

        var lastWeek = weeks[^1].ToList();
        var week = new OhlcPeriod(
            lastWeek.Max(r => r.High),
            lastWeek.Min(r => r.Low),
            lastWeek.OrderBy(r => r.Date).Last().Close);

        var levels = LevelCalculator.Calculate(new OhlcPeriod(previous.High, previous.Low, previous.Close), week);
        return (previous, week, levels);
    }
}
