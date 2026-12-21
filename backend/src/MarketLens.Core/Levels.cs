namespace MarketLens.Core;

/// <summary>High, low and close of one COMPLETED period (a session or a week).</summary>
public sealed record OhlcPeriod(decimal High, decimal Low, decimal Close)
{
    /// <summary>Same rule as frontend/levels.js: finite values with low &lt;= close &lt;= high.</summary>
    public void Validate(string label)
    {
        if (High <= 0 || Low <= 0 || Low > High || Close < Low || Close > High)
            throw new ArgumentException($"{label} needs positive values with low <= close <= high.");
    }
}

public sealed record CprBand(decimal Low, decimal Pivot, decimal High);

/// <summary>The seven references the level map shows. CPR is one band with a pivot.</summary>
public sealed record Levels(
    decimal PDH, decimal PDL, decimal PDC,
    decimal R1, decimal S1, decimal WP,
    CprBand CPR);

public static class LevelCalculator
{
    /// <summary>
    /// Port of calculateLevels() in frontend/levels.js, using decimal instead of double.
    /// Daily: P = (H+L+C)/3, R1 = 2P-L, S1 = 2P-H, BC = (H+L)/2, TC = 2P-BC (boundaries sorted).
    /// Weekly pivot uses the previous COMPLETED week's high, low and close.
    /// </summary>
    public static Levels Calculate(OhlcPeriod previousDay, OhlcPeriod previousWeek)
    {
        previousDay.Validate("Previous day");
        previousWeek.Validate("Previous week");

        var pivot = (previousDay.High + previousDay.Low + previousDay.Close) / 3m;
        var midpoint = (previousDay.High + previousDay.Low) / 2m;
        var reflected = 2m * pivot - midpoint;

        return new Levels(
            PDH: previousDay.High,
            PDL: previousDay.Low,
            PDC: previousDay.Close,
            R1: 2m * pivot - previousDay.Low,
            S1: 2m * pivot - previousDay.High,
            WP: (previousWeek.High + previousWeek.Low + previousWeek.Close) / 3m,
            CPR: new CprBand(Math.Min(midpoint, reflected), pivot, Math.Max(midpoint, reflected)));
    }
}
