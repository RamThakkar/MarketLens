using System.Text.Json;
using MarketLens.Core;

namespace MarketLens.Tests;

public class LevelTests
{
    private static decimal R(decimal x) => Math.Round(x, 2, MidpointRounding.AwayFromZero);

    [Fact]
    public void Seven_references_for_the_21_dec_replay_match_levels_js()
    {
        // Same inputs and expected values as tests/levels.test.cjs.
        var lv = LevelCalculator.Calculate(new(25819.60m, 25543.30m, 25728.55m), new(26050.20m, 25455.90m, 25728.55m));
        Assert.Equal([25851.00m, 25574.70m, 25744.88m], [R(lv.R1), R(lv.S1), R(lv.WP)]);
        Assert.Equal([25681.45m, 25697.15m, 25712.85m], [R(lv.CPR.Low), R(lv.CPR.Pivot), R(lv.CPR.High)]);
    }

    [Theory]
    [InlineData(10)]
    [InlineData(15)]
    [InlineData(20)]
    public void Cpr_boundaries_stay_ordered(decimal close)
    {
        var week = new OhlcPeriod(26050.2m, 25455.9m, 25728.55m);
        var cpr = LevelCalculator.Calculate(new(20, 10, close), week).CPR;
        Assert.True(cpr.Low <= cpr.Pivot && cpr.High >= cpr.Pivot);
        Assert.Equal(2 * cpr.Pivot, cpr.Low + cpr.High);
    }

    [Fact]
    public void Inconsistent_prices_are_rejected()
    {
        var week = new OhlcPeriod(26050.2m, 25455.9m, 25728.55m);
        Assert.Throws<ArgumentException>(() => LevelCalculator.Calculate(new(100, 200, 150), week));   // low > high
        Assert.Throws<ArgumentException>(() => LevelCalculator.Calculate(new(200, 100, 250), week));   // close above high
        Assert.Throws<ArgumentException>(() => LevelCalculator.Calculate(new(200, 100, 0), week));     // zero close
    }

    private sealed record Rec(string date, decimal open, decimal high, decimal low, decimal close);
    private sealed record Case(string date, decimal PDH, decimal PDL, decimal PDC, decimal R1, decimal S1, decimal WP,
        decimal CprLow, decimal CprPivot, decimal CprHigh);
    private sealed record Fixture(List<Rec> records, List<Case> cases);

    [Fact]
    public void Csharp_reproduces_levels_js_for_every_prototype_prep_date()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "levels_parity.json");
        var fx = JsonSerializer.Deserialize<Fixture>(File.ReadAllText(path))!;
        var records = fx.records.Select(r => new DailyRecord(DateOnly.Parse(r.date), r.open, r.high, r.low, r.close)).ToList();
        Assert.Equal(6, fx.cases.Count);

        // C# uses exact decimal arithmetic; levels.js uses binary doubles. They can differ by one cent when the
        // exact value ends in a half cent (16 Dec CPR top is exactly 25932.725: decimal gives .73, JS toFixed gives .72).
        static void Near(decimal js, decimal cs) => Assert.True(Math.Abs(js - cs) <= 0.01m, $"JS {js} vs C# {cs}");
        foreach (var c in fx.cases)
        {
            var (_, _, lv) = PrepLevelService.Build(records, DateOnly.Parse(c.date));
            Near(c.PDH, R(lv.PDH)); Near(c.PDL, R(lv.PDL)); Near(c.PDC, R(lv.PDC));
            Near(c.R1, R(lv.R1)); Near(c.S1, R(lv.S1)); Near(c.WP, R(lv.WP));
            Near(c.CprLow, R(lv.CPR.Low)); Near(c.CprPivot, R(lv.CPR.Pivot)); Near(c.CprHigh, R(lv.CPR.High));
        }

        var (_, _, dec16) = PrepLevelService.Build(records, new DateOnly(2026, 12, 16));
        Assert.Equal(25932.725m, dec16.CPR.High);   // exact, not a rounded float
    }

    [Fact]
    public void The_prep_day_and_the_in_progress_week_are_excluded()
    {
        // Tue 22 Dec: previous session is Mon 21 Dec, but the weekly bar must be the full week of 14-18 Dec.
        var recs = new List<DailyRecord>
        {
            new(new(2026,12,14), 100, 110, 90, 105), new(new(2026,12,15), 105, 120, 95, 100),
            new(new(2026,12,18), 100, 115, 85, 112), new(new(2026,12,21), 112, 130, 80, 90),
            new(new(2026,12,22), 90, 999, 1, 50),   // the prep day itself must be ignored
        };
        var (prev, week, _) = PrepLevelService.Build(recs, new(2026, 12, 22));
        Assert.Equal(new DateOnly(2026, 12, 21), prev.Date);
        Assert.Equal(new OhlcPeriod(120, 85, 112), week);
    }

    [Fact]
    public void Missing_history_is_reported_not_guessed()
    {
        Assert.Throws<MissingDataException>(() => PrepLevelService.Build([], new(2026, 12, 22)));
        // Only the current week exists: there is no completed week to use.
        var thisWeek = new List<DailyRecord> { new(new(2026, 12, 21), 1, 3, 1, 2) };
        Assert.Throws<MissingDataException>(() => PrepLevelService.Build(thisWeek, new(2026, 12, 22)));
    }
}
