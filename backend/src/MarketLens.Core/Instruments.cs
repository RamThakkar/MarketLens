namespace MarketLens.Core;

/// <summary>
/// One tradable index. NseIndexName is the row name in NSE's end-of-day file; null means NSE does not publish
/// this index (Sensex is a BSE index), so its official daily close needs another source.
/// AngelOneToken comes from TradingCompanion's seed data and is NOT verified against the current instrument master.
/// </summary>
public sealed record Instrument(string Code, string Name, string? NseIndexName, string TechnovusRepo,
    string TechnovusPrefix, string Exchange, string AngelOneToken, DateOnly FirstMinuteDate)
{
    /// <summary>Source tag of the FINAL daily records levels are built from. Sensex has no automatic source yet, so it uses values entered by hand from BSE.</summary>
    public string OfficialDailySource => NseIndexName is not null ? "NSE_IND_CLOSE" : "BSE_MANUAL";

    public static readonly Instrument Nifty50 = new("NIFTY50", "NIFTY 50", "Nifty 50",
        "nifty50-historical-data", "NIFTY50", "NSE", "99926000", new DateOnly(2017, 4, 3));
    public static readonly Instrument BankNifty = new("BANKNIFTY", "BANK NIFTY", "Nifty Bank",
        "banknifty-historical-data", "BANKNIFTY", "NSE", "99926009", new DateOnly(2021, 8, 4));
    public static readonly Instrument Sensex = new("SENSEX", "SENSEX", null,
        "sensex-historical-data", "SENSEX", "BSE", "99919000", new DateOnly(2023, 1, 2));

    public static IReadOnlyList<Instrument> All { get; } = [Nifty50, BankNifty, Sensex];

    public static Instrument? Find(string code)
        => All.FirstOrDefault(i => i.Code.Equals(code, StringComparison.OrdinalIgnoreCase));

    /// <summary>First calendar year that Technovus publishes as monthly files. Earlier years are one file per year.</summary>
    public const int FirstMonthlyYear = 2026;

    /// <summary>
    /// The archive file that holds a given month: one file per year through 2025
    /// (.../1min/2025/NIFTY50_1min_2025.csv, no Volume column) and monthly files from 2026
    /// (.../1min/2026/NIFTY50_1min_2026-12.csv). Per each repo's README.
    /// </summary>
    public (string Url, string Name) TechnovusFile(int year, int month)
    {
        var name = year >= FirstMonthlyYear
            ? $"{TechnovusPrefix}_1min_{year}-{month:00}.csv"
            : $"{TechnovusPrefix}_1min_{year}.csv";
        return ($"https://raw.githubusercontent.com/technovusin/{TechnovusRepo}/main/1min/{year}/{name}", name);
    }
}
