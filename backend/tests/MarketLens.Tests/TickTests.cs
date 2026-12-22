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

public class LiveSyncClockTests
{
    [Fact]
    public void The_ist_clock_can_be_turned_into_a_datetimeoffset_with_the_ist_offset()
    {
        // This threw ArgumentException while the clock kept Kind = Utc, so the live sync never stored a candle.
        var now = MarketLens.Api.LiveCandleSync.IstClock(new DateTime(2026, 12, 22, 4, 43, 0, DateTimeKind.Utc));
        Assert.Equal(DateTimeKind.Unspecified, now.Kind);
        Assert.Equal(new DateTime(2026, 12, 22, 10, 13, 0), now);
        var open = new DateTimeOffset(now.Date.AddHours(9).AddMinutes(15), MarketLens.Core.CandleValidator.IstOffset);
        Assert.Equal(new DateTime(2026, 12, 22, 3, 45, 0), open.UtcDateTime);
    }
}

public class ClosedMinuteTests
{
    [Fact]
    public void A_minute_that_closes_is_kept_for_the_chart_even_if_the_data_feed_misses_it()
    {
        var t = new MarketLens.Api.LiveTicks();
        var ist = TimeSpan.FromHours(5.5);
        DateTimeOffset At(int h, int m, int s) => new(2026, 12, 22, h, m, s, ist);
        t.OnTick("NIFTY50", 100m, At(9, 15, 2)); t.OnTick("NIFTY50", 105m, At(9, 15, 30)); t.OnTick("NIFTY50", 99m, At(9, 15, 50));
        t.OnTick("NIFTY50", 101m, At(9, 16, 1));
        var closed = Assert.Single(t.ClosedMinutes("NIFTY50", new DateOnly(2026, 12, 22)));
        Assert.Equal((0, 100m, 105m, 99m, 99m), closed);
        Assert.Empty(t.ClosedMinutes("NIFTY50", new DateOnly(2026, 12, 21)));
    }
}

public class PreOpenObservationTests
{
    private static DateTimeOffset At(int h, int m, int s) => new(2026, 12, 22, h, m, s, TimeSpan.FromHours(5.5));

    [Fact]
    public void Observations_keep_the_exchange_stamp_and_drop_repeats()
    {
        var t = new MarketLens.Api.LiveTicks();
        t.OnTick("NIFTY50", 25570m, At(9, 11, 0));
        t.OnTick("NIFTY50", 25570m, At(9, 11, 0));      // the same stamp and price again: a repeat
        t.OnTick("NIFTY50", 25571m, At(9, 11, 20));
        var o = t.Observations("NIFTY50", new DateOnly(2026, 12, 22));
        Assert.Equal(2, o.Count);
        Assert.All(o, x => Assert.True(x.Stamped));
        Assert.Equal(At(9, 11, 20).ToUnixTimeMilliseconds(), o[1].T);
    }

    [Fact]
    public void A_tick_stamped_with_the_server_clock_is_marked_unstamped()
    {
        var t = new MarketLens.Api.LiveTicks();
        t.OnTick("NIFTY50", 25570m, At(9, 11, 0), exchangeStamped: false);
        Assert.False(Assert.Single(t.Observations("NIFTY50", new DateOnly(2026, 12, 22))).Stamped);
    }

    [Fact]
    public void Only_the_asked_date_and_the_pre_open_window_are_returned_and_instruments_stay_apart()
    {
        var t = new MarketLens.Api.LiveTicks();
        t.OnTick("NIFTY50", 25570m, At(9, 11, 0));
        t.OnTick("NIFTY50", 25580m, At(9, 40, 0));       // after the opening minute: not an observation for the settled check
        t.OnTick("BANKNIFTY", 60000m, At(9, 11, 5));
        Assert.Single(t.Observations("NIFTY50", new DateOnly(2026, 12, 22)));
        Assert.Empty(t.Observations("NIFTY50", new DateOnly(2026, 12, 21)));
        Assert.Equal(60000m, Assert.Single(t.Observations("BANKNIFTY", new DateOnly(2026, 12, 22))).P);
    }
}
