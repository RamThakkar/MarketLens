using MarketLens.Core;

namespace MarketLens.Tests;

public class SourceTests
{
    private const string Header = "Epoch,Timestamp,Open,High,Low,Close,Volume";

    // 2026-12-21 09:15 IST = 03:45 UTC. Epoch taken from the real Technovus file (1797846300 + 0).
    private static long Epoch(string ist) =>
        new DateTimeOffset(DateTime.Parse(ist), CandleValidator.IstOffset).ToUnixTimeSeconds();

    private static string Row(string ist, string o = "100", string h = "110", string l = "90", string c = "105", string v = "5")
        => $"{Epoch(ist)},{ist.Replace(' ', 'T')}:00,{o},{h},{l},{c},{v}";

    [Fact]
    public void Real_row_from_the_archive_parses_with_ist_to_utc_conversion()
    {
        // Verbatim last row of NIFTY50_1min_2026-12.csv as downloaded.
        var csv = Header + "\n1797847140,2026-12-21T15:29:00,25554.65,25561.75,25548.5,25553.7,902178\n";
        var (candles, issues) = TechnovusCsv.Parse(new StringReader(csv));
        Assert.Empty(issues);
        var c = Assert.Single(candles);
        Assert.Equal(new DateTimeOffset(2026, 12, 21, 9, 59, 0, TimeSpan.Zero), c.StartUtc); // 15:29 IST
        Assert.Equal(25553.7m, c.Close);
    }

    [Fact]
    public void Older_files_without_a_volume_column_parse_with_null_volume()
    {
        var csv = "Epoch,Timestamp,Open,High,Low,Close\n1797847140,2026-12-21T15:29:00,25554.65,25561.75,25548.5,25553.7\n";
        var (candles, issues) = TechnovusCsv.Parse(new StringReader(csv));
        Assert.Empty(issues);
        Assert.Null(Assert.Single(candles).Volume);
    }

    [Fact]
    public void A_wrong_timezone_assumption_is_caught_by_the_epoch_check()
    {
        var csv = Header + "\n1797847140,2026-12-21T09:29:00,1,2,1,2,3\n"; // epoch is 15:29 IST, text says 09:29
        var (candles, issues) = TechnovusCsv.Parse(new StringReader(csv));
        Assert.Empty(candles);
        Assert.Equal(IssueKind.EpochMismatch, Assert.Single(issues).Kind);
    }

    [Fact]
    public void Bad_header_and_bad_rows_are_reported()
    {
        Assert.Equal(IssueKind.UnparsableRow, Assert.Single(TechnovusCsv.Parse(new StringReader("a,b,c")).Issues).Kind);
        var (candles, issues) = TechnovusCsv.Parse(new StringReader(Header + "\nnot,a,row\n"));
        Assert.Empty(candles);
        Assert.Single(issues);
    }

    [Fact]
    public void Validator_rejects_bad_candles_and_flags_incomplete_sessions()
    {
        var csv = string.Join("\n", Header,
            Row("2026-12-21 09:15"),                       // good
            Row("2026-12-21 09:15"),                       // duplicate
            Row("2026-12-21 09:16", h: "80"),              // high below low -> invalid
            Row("2026-12-21 09:17", l: "0", o: "0"),       // non-positive
            Row("2026-12-21 15:30"),                       // outside session (starts at close)
            Row("2026-12-21 09:00"));                      // before open
        var (candles, parseIssues) = TechnovusCsv.Parse(new StringReader(csv));
        Assert.Empty(parseIssues);
        var report = CandleValidator.Validate(candles);

        Assert.Single(report.Accepted);
        var kinds = report.Issues.Select(i => i.Kind).ToHashSet();
        Assert.Contains(IssueKind.DuplicateTimestamp, kinds);
        Assert.Contains(IssueKind.InvalidOhlc, kinds);
        Assert.Contains(IssueKind.NonPositivePrice, kinds);
        Assert.Contains(IssueKind.OutsideSession, kinds);
        Assert.Contains(IssueKind.IncompleteSession, kinds);
        Assert.False(Assert.Single(report.Sessions).Complete);
    }

    [Fact]
    public void A_full_session_has_375_minutes_and_is_complete()
    {
        var start = new DateTimeOffset(2026, 12, 21, 9, 15, 0, CandleValidator.IstOffset);
        var candles = Enumerable.Range(0, 375).Select(i => new Candle1m(start.AddMinutes(i), 10, 11, 9, 10, 1)).ToList();
        var report = CandleValidator.Validate(candles);
        Assert.Empty(report.Issues);
        Assert.True(Assert.Single(report.Sessions).Complete);
    }

    // Verbatim from NSE's ind_close_all_21122026.csv (first two rows).
    private const string NseSample =
        "Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n" +
        "Nifty 50,21-12-2026,25730.15,25761.15,25532.85,25562.55,-166.0,-.65,320977090,41159.92,20.82,3.14,1.34\n" +
        "Nifty Next 50,21-12-2026,73196.55,73300.00,72000.00,72500.00,-1,-.1,1,1,1,1,1\n";

    [Fact]
    public void Nse_official_close_is_the_nse_value_not_the_last_minute()
    {
        var r = NseIndexClose.ParseIndex(NseSample, new DateOnly(2026, 12, 21), "Nifty 50")!;
        Assert.Equal(new DailyRecord(new(2026, 12, 21), 25730.15m, 25761.15m, 25532.85m, 25562.55m), r);
        Assert.NotEqual(25553.70m, r.Close); // the last minute candle closed at 25553.70
    }

    [Fact]
    public void Nse_file_for_another_date_or_without_the_row_is_never_accepted()
    {
        Assert.Throws<FormatException>(() => NseIndexClose.ParseIndex(NseSample, new DateOnly(2026, 12, 18), "Nifty 50"));
        Assert.Throws<FormatException>(() => NseIndexClose.ParseIndex("wrong header\n", new DateOnly(2026, 12, 21), "Nifty 50"));
        var noRow = NseSample.Split('\n')[0] + "\nNifty Next 50,21-12-2026,1,2,1,2,0,0,0,0,0,0,0\n";
        Assert.Null(NseIndexClose.ParseIndex(noRow, new DateOnly(2026, 12, 21), "Nifty 50"));
        var bad = NseSample.Replace("25562.55", "29999.00"); // close above high
        Assert.Throws<ArgumentException>(() => NseIndexClose.ParseIndex(bad, new DateOnly(2026, 12, 21), "Nifty 50"));
    }

    [Fact]
    public void File_name_follows_nse_convention() =>
        Assert.Equal("ind_close_all_21122026.csv", NseIndexClose.FileName(new DateOnly(2026, 12, 21)));

    [Fact]
    public void Bank_nifty_row_is_read_by_its_nse_name_from_the_same_file()
    {
        var csv = NseSample + "Nifty Bank,21-12-2026,62900.00,63100.00,62500.00,62600.00,-300,-.5,1,1,1,1,1\n";
        var r = NseIndexClose.ParseIndex(csv, new DateOnly(2026, 12, 21), Instrument.BankNifty.NseIndexName!)!;
        Assert.Equal(62600.00m, r.Close);
        Assert.Equal(25562.55m, NseIndexClose.ParseIndex(csv, new DateOnly(2026, 12, 21), Instrument.Nifty50.NseIndexName!)!.Close);
    }

    [Fact]
    public void Instruments_resolve_and_build_the_public_archive_urls()
    {
        Assert.Same(Instrument.BankNifty, Instrument.Find("banknifty"));
        Assert.Null(Instrument.Find("GOLD"));
        Assert.Equal("https://raw.githubusercontent.com/technovusin/nifty50-historical-data/main/1min/2026/NIFTY50_1min_2026-12.csv",
            Instrument.Nifty50.TechnovusFile(2026, 12).Url);
        Assert.Equal("https://raw.githubusercontent.com/technovusin/sensex-historical-data/main/1min/2026/SENSEX_1min_2026-01.csv",
            Instrument.Sensex.TechnovusFile(2026, 1).Url);
        // Through 2025 the archive holds one file per year, so every month maps to the same file.
        Assert.Equal(Instrument.BankNifty.TechnovusFile(2024, 3), Instrument.BankNifty.TechnovusFile(2024, 11));
        Assert.Equal("https://raw.githubusercontent.com/technovusin/banknifty-historical-data/main/1min/2024/BANKNIFTY_1min_2024.csv",
            Instrument.BankNifty.TechnovusFile(2024, 3).Url);
        Assert.Equal(new DateOnly(2017, 4, 3), Instrument.Nifty50.FirstMinuteDate);
        Assert.Null(Instrument.Sensex.NseIndexName); // Sensex is a BSE index
        Assert.Equal("NSE_IND_CLOSE", Instrument.BankNifty.OfficialDailySource);
        Assert.Equal("BSE_MANUAL", Instrument.Sensex.OfficialDailySource);
    }

    // Verbatim from NSE's ind_close_all_06042023.csv: the date column reads 04-06-2023 for 6 April 2023.
    private const string NseSwapped =
        "Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n" +
        "Nifty 50,04-06-2023,17533.85,17638.7,17502.85,17599.15,1,1,1,1,1,1,1\n";

    [Fact]
    public void A_month_day_swapped_date_is_accepted_only_when_the_swap_equals_the_requested_date()
    {
        var (rec, swapped) = NseIndexClose.ParseIndexDetailed(NseSwapped, new DateOnly(2023, 4, 6), "Nifty 50");
        Assert.True(swapped);
        Assert.Equal(new DailyRecord(new(2023, 4, 6), 17533.85m, 17638.70m, 17502.85m, 17599.15m), rec);

        // A file for some other day must still be refused, whichever way its date is read.
        Assert.Throws<FormatException>(() => NseIndexClose.ParseIndexDetailed(NseSwapped, new DateOnly(2023, 4, 7), "Nifty 50"));
        Assert.Throws<FormatException>(() => NseIndexClose.ParseIndexDetailed(NseSwapped, new DateOnly(2023, 5, 6), "Nifty 50"));
        // A correctly formatted date is not flagged.
        Assert.False(NseIndexClose.ParseIndexDetailed(NseSample, new DateOnly(2026, 12, 21), "Nifty 50").DateSwapped);
    }
}
