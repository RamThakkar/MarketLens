using System.Globalization;

namespace MarketLens.Core;

/// <summary>
/// Parses Technovus one-minute archives: Epoch,Timestamp,Open,High,Low,Close and, from 2026 only, Volume.
/// The Timestamp is IST wall-clock time. The Epoch is cross-checked against it so a wrong timezone
/// assumption shows up as an EpochMismatch issue instead of silently shifting every candle.
/// </summary>
public static class TechnovusCsv
{
    public static (List<Candle1m> Candles, List<DataIssue> Issues) Parse(TextReader reader)
    {
        var candles = new List<Candle1m>();
        var issues = new List<DataIssue>();
        var header = reader.ReadLine();
        var hasVolume = header is not null && header.TrimEnd().Equals("Epoch,Timestamp,Open,High,Low,Close,Volume", StringComparison.Ordinal);
        var noVolume = header is not null && header.TrimEnd().Equals("Epoch,Timestamp,Open,High,Low,Close", StringComparison.Ordinal);
        if (!hasVolume && !noVolume)
        {
            issues.Add(new(IssueKind.UnparsableRow, "header", $"Unexpected header: '{header}'."));
            return (candles, issues);
        }

        var line = 1;
        string? row;
        while ((row = reader.ReadLine()) is not null)
        {
            line++;
            if (string.IsNullOrWhiteSpace(row)) continue;
            var f = row.Split(',');
            var where = $"line {line}";
            long vol = 0;
            if (f.Length < (hasVolume ? 7 : 6) ||
                !long.TryParse(f[0], NumberStyles.None, CultureInfo.InvariantCulture, out var epoch) ||
                !DateTime.TryParseExact(f[1], "yyyy-MM-dd'T'HH:mm:ss", CultureInfo.InvariantCulture, DateTimeStyles.None, out var wall) ||
                !TryDec(f[2], out var o) || !TryDec(f[3], out var h) || !TryDec(f[4], out var l) || !TryDec(f[5], out var c) ||
                (hasVolume && !long.TryParse(f[6], NumberStyles.None, CultureInfo.InvariantCulture, out vol)))
            {
                issues.Add(new(IssueKind.UnparsableRow, where, row.Length > 120 ? row[..120] : row));
                continue;
            }

            var startUtc = new DateTimeOffset(DateTime.SpecifyKind(wall, DateTimeKind.Unspecified), CandleValidator.IstOffset).ToUniversalTime();
            if (startUtc.ToUnixTimeSeconds() != epoch)
            {
                issues.Add(new(IssueKind.EpochMismatch, where,
                    $"Epoch {epoch} does not equal {f[1]} IST ({startUtc.ToUnixTimeSeconds()})."));
                continue;
            }
            candles.Add(new Candle1m(startUtc, o, h, l, c, hasVolume ? vol : null));
        }
        return (candles, issues);
    }

    private static bool TryDec(string s, out decimal v)
        => decimal.TryParse(s, NumberStyles.Number, CultureInfo.InvariantCulture, out v);
}

/// <summary>
/// Parses NSE's end-of-day index file (archives.nseindia.com/content/indices/ind_close_all_DDMMYYYY.csv).
/// Returns the requested index row (e.g. "Nifty 50", "Nifty Bank"), or null when the file has no such row.
/// Throws when the row is present but unusable or belongs to another date, so a wrong file is never stored
/// as the official close.
/// </summary>
public static class NseIndexClose
{
    public static string FileName(DateOnly date) => $"ind_close_all_{date:ddMMyyyy}.csv";

    public static DailyRecord? ParseIndex(string csv, DateOnly expectedDate, string indexName)
        => ParseIndexDetailed(csv, expectedDate, indexName).Record;

    /// <summary>
    /// Same as ParseIndex, and also reports DateSwapped: NSE printed the date as MM-DD-YYYY in a few files
    /// (6, 10 and 11 April 2023). It is accepted ONLY when swapping day and month gives exactly the requested date,
    /// so a file for a genuinely different day is still refused.
    /// </summary>
    public static (DailyRecord? Record, bool DateSwapped) ParseIndexDetailed(string csv, DateOnly expectedDate, string indexName)
    {
        using var reader = new StringReader(csv);
        var header = reader.ReadLine();
        if (header is null || !header.StartsWith("Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value", StringComparison.Ordinal))
            throw new FormatException("Unexpected NSE index file header.");

        string? row;
        while ((row = reader.ReadLine()) is not null)
        {
            var f = row.Split(',');
            if (f.Length < 6 || !f[0].Trim().Equals(indexName, StringComparison.OrdinalIgnoreCase)) continue;

            if (!DateOnly.TryParseExact(f[1].Trim(), "dd-MM-yyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
                throw new FormatException($"Unreadable date '{f[1]}' on the {indexName} row.");
            var swapped = false;
            if (date != expectedDate)
            {
                var flipped = date.Day <= 12 ? new DateOnly(date.Year, date.Day, date.Month) : (DateOnly?)null;
                if (flipped != expectedDate)
                    throw new FormatException($"File holds {date:yyyy-MM-dd}, expected {expectedDate:yyyy-MM-dd}.");
                swapped = true;
            }

            if (!decimal.TryParse(f[2], NumberStyles.Number, CultureInfo.InvariantCulture, out var o) ||
                !decimal.TryParse(f[3], NumberStyles.Number, CultureInfo.InvariantCulture, out var h) ||
                !decimal.TryParse(f[4], NumberStyles.Number, CultureInfo.InvariantCulture, out var l) ||
                !decimal.TryParse(f[5], NumberStyles.Number, CultureInfo.InvariantCulture, out var c))
                throw new FormatException($"Unreadable prices on the {indexName} row.");

            new OhlcPeriod(h, l, c).Validate($"NSE {indexName} row");
            return (new DailyRecord(expectedDate, o, h, l, c), swapped);
        }
        return (null, false);
    }
}
