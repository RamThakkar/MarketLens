namespace MarketLens.Data;

/// <summary>
/// The same minute can be stored from two sources (the public archive and Angel One). Both rows are kept so the
/// provenance is never lost, but everything that READS candles takes exactly one row per minute: Angel One first,
/// the archive only where Angel One has no candle.
/// </summary>
public static class CandleMerge
{
    public static readonly string[] Preferred = [Sources.AngelOneMinute, Sources.TechnovusMinute];

    public static List<Candle1mRow> OnePerMinute(IEnumerable<Candle1mRow> rows) =>
        rows.Where(r => Array.IndexOf(Preferred, r.Source) >= 0)
            .GroupBy(r => r.StartUtc)
            .Select(g => g.OrderBy(r => Array.IndexOf(Preferred, r.Source)).First())
            .OrderBy(r => r.StartUtc).ToList();
}
