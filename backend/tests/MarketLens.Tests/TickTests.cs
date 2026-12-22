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

public class CommodityPickerTests
{
    private static MarketLens.AngelOne.ScripRow Row(string name, string exp, string token, string type = "FUTCOM", string exch = "MCX") =>
        new() { Name = name, Expiry = exp, Token = token, Symbol = name + exp + "FUT", InstrumentType = type, Exchange = exch };
    private static readonly DateOnly Today = new(2026, 12, 22);

    [Fact]
    public void Picks_the_nearest_unexpired_contract_of_exactly_Gold_and_Crude_Oil()
    {
        var rows = new[]
        {
            Row("GOLD", "05FEB2027", "3"), Row("GOLD", "05DEC2026", "1"), Row("GOLD", "05JAN2027", "2"),            // 05 Dec has passed
            Row("GOLDM", "05JAN2027", "9"), Row("GOLDPETAL", "05JAN2027", "8"), Row("CRUDEOILM", "20JAN2027", "7"),   // different contracts
            Row("CRUDEOIL", "19JAN2027", "5"), Row("CRUDEOIL", "18DEC2026", "4"), Row("CRUDEOIL", "17FEB2027", "6"),
            Row("GOLD", "05JAN2027", "11", type: "OPTFUT"), Row("GOLD", "05JAN2027", "12", exch: "NSE"),            // not futures on MCX
        };
        var got = MarketLens.AngelOne.CommodityPicker.Pick(rows, Today);
        Assert.Equal(["GOLD", "CRUDEOIL"], got.Select(c => c.Code));
        Assert.Equal("2", got[0].Token);
        Assert.Equal("5", got[1].Token);
        Assert.Equal(new DateOnly(2027, 1, 5), got[0].Expiry);
    }

    [Fact]
    public void A_contract_that_expires_today_is_still_listed_and_unknown_dates_are_ignored()
    {
        var got = MarketLens.AngelOne.CommodityPicker.Pick([Row("GOLD", "22DEC2026", "1"), Row("CRUDEOIL", "garbage", "2")], Today);
        Assert.Equal("GOLD", Assert.Single(got).Code);
    }

    [Fact]
    public void Nothing_is_invented_when_the_master_has_no_match() =>
        Assert.Empty(MarketLens.AngelOne.CommodityPicker.Pick([Row("SILVER", "05JAN2027", "1")], Today));
}

public class McxTickWindowTests
{
    [Fact]
    public void CommodityMinutesBeforeAndAfterTheIndexSessionAreKept_IndexMinutesStillAreNot()
    {
        var t = new MarketLens.Api.LiveTicks();
        var ist = TimeSpan.FromHours(5.5);
        // 21:30 IST on a weekday: outside the index session, inside MCX.
        var evening = new DateTimeOffset(2026, 12, 21, 21, 30, 5, ist);
        t.OnTick("GOLD", 125000m, evening);
        t.OnTick("NIFTY50", 25000m, evening);
        var json = t.Changes(0)!;
        Assert.Contains("\"i\":\"GOLD\"", json);
        Assert.Contains("[735,", json);                     // 21:30 is 735 minutes after 09:15
        Assert.Equal(1, System.Text.RegularExpressions.Regex.Matches(json, "\"m\":\\[").Count);   // NIFTY50 has no forming minute
        t.OnTick("GOLD", 125010m, new DateTimeOffset(2026, 12, 21, 9, 5, 0, ist));   // the 09:00 MCX open is minute -15 to -1
        Assert.Contains("[-10,", t.Changes(0)!);
    }
}
