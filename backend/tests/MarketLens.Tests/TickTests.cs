using MarketLens.Api;
using Xunit;

namespace MarketLens.Tests;

public class TickTests
{
    private static DateTimeOffset Ist(int h, int m, int s) => new(2026, 12, 22, h, m, s, TimeSpan.FromHours(5.5));

    [Fact]
    public void Ticks_in_one_minute_build_one_forming_candle()
    {
        var t = new LiveTicks();
        t.OnTick("NIFTY50", 100m, Ist(9, 15, 2));
        t.OnTick("NIFTY50", 103m, Ist(9, 15, 20));
        t.OnTick("NIFTY50", 99m, Ist(9, 15, 40));
        t.OnTick("NIFTY50", 101m, Ist(9, 15, 59));
        var json = t.Changes(0)!;
        Assert.Contains("\"m\":[0,100.00,103.00,99.00,101.00]", json);
        t.OnTick("NIFTY50", 102m, Ist(9, 16, 1));   // next minute opens a new candle
        Assert.Contains("\"m\":[1,102.00,102.00,102.00,102.00]", t.Changes(0)!);
    }

    [Fact]
    public void Ticks_after_the_session_move_the_price_but_not_the_candle()
    {
        var t = new LiveTicks();
        t.OnTick("SENSEX", 50m, Ist(15, 29, 30));
        t.OnTick("SENSEX", 60m, Ist(15, 39, 0));    // closing print, outside 09:15-15:29
        var json = t.Changes(0)!;
        Assert.Contains("\"ltp\":60.00", json);
        Assert.Contains("\"m\":[374,50.00,50.00,50.00,50.00]", json);
    }

    [Fact]
    public void Nothing_to_report_when_nothing_changed()
    {
        var t = new LiveTicks();
        t.OnTick("NIFTY50", 1m, Ist(10, 0, 0));
        Assert.Null(t.Changes(t.Version));
    }
}
