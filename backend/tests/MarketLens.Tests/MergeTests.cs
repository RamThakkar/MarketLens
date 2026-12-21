using MarketLens.Data;
using Xunit;

namespace MarketLens.Tests;

public class MergeTests
{
    private static Candle1mRow Row(string source, DateTime t, decimal close) => new()
    { Instrument = "NIFTY50", StartUtc = t, Open = close, High = close + 1, Low = close - 1, Close = close, Source = source };

    [Fact]
    public void One_row_per_minute_and_Angel_One_wins()
    {
        var t = new DateTime(2026, 12, 18, 9, 59, 0, DateTimeKind.Utc);
        var rows = new[]
        {
            Row(Sources.TechnovusMinute, t, 100), Row(Sources.AngelOneMinute, t, 101),
            Row(Sources.TechnovusMinute, t.AddMinutes(1), 102),      // only the archive has this minute
            Row("SOMETHING_ELSE", t.AddMinutes(2), 999),             // unknown sources are never read
        };
        var merged = CandleMerge.OnePerMinute(rows);
        Assert.Equal(2, merged.Count);
        Assert.Equal(101, merged[0].Close);
        Assert.Equal(Sources.AngelOneMinute, merged[0].Source);
        Assert.Equal(102, merged[1].Close);
    }
}
