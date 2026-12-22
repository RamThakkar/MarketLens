using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MarketLens.AngelOne;

/// <summary>One MCX futures contract MarketLens follows. Gold is quoted in INR per 10 g and Crude Oil in INR per barrel.</summary>
public sealed record Commodity(string Code, string Name, string Symbol, string Token, DateOnly Expiry)
{
    public string Contract => $"{Symbol} · expires {Expiry:d MMM yyyy}";
}

/// <summary>A row of Angel One's public instrument master (only the columns used here).</summary>
public sealed class ScripRow
{
    [JsonPropertyName("token")] public string? Token { get; set; }
    [JsonPropertyName("symbol")] public string? Symbol { get; set; }
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("expiry")] public string? Expiry { get; set; }
    [JsonPropertyName("instrumenttype")] public string? InstrumentType { get; set; }
    [JsonPropertyName("exch_seg")] public string? Exchange { get; set; }
}

public static class CommodityPicker
{
    /// <summary>The commodities shown, by instrument-master name. Only these exact names: GOLDM, GOLDPETAL and CRUDEOILM are different contracts.</summary>
    public static readonly (string Code, string Name, string MasterName)[] Wanted = [("GOLD", "Gold", "GOLD"), ("CRUDEOIL", "Crude Oil", "CRUDEOIL")];

    public static bool TryParseExpiry(string? s, out DateOnly d)
        => DateOnly.TryParseExact(s?.Trim(), "ddMMMyyyy", CultureInfo.InvariantCulture, DateTimeStyles.None, out d);

    /// <summary>For each wanted commodity, the MCX futures contract with the nearest expiry that has not passed. Nothing is guessed: a commodity with no such row is left out.</summary>
    public static IReadOnlyList<Commodity> Pick(IEnumerable<ScripRow> rows, DateOnly today)
    {
        var found = new Dictionary<string, Commodity>();
        foreach (var r in rows)
        {
            if (r.Exchange != "MCX" || r.InstrumentType != "FUTCOM" || string.IsNullOrWhiteSpace(r.Token) || string.IsNullOrWhiteSpace(r.Symbol)) continue;
            var w = Wanted.FirstOrDefault(x => x.MasterName == r.Name);
            if (w.Code is null || !TryParseExpiry(r.Expiry, out var exp) || exp < today) continue;
            if (!found.TryGetValue(w.Code, out var cur) || exp < cur.Expiry) found[w.Code] = new Commodity(w.Code, w.Name, r.Symbol!, r.Token!, exp);
        }
        return Wanted.Where(w => found.ContainsKey(w.Code)).Select(w => found[w.Code]).ToList();
    }
}

/// <summary>Reads Angel One's public instrument master as a stream, keeping only MCX futures rows (the file is large).</summary>
public static class ScripMaster
{
    public const string Url = "https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json";

    public static async Task<List<ScripRow>> ReadMcxFuturesAsync(Stream s, CancellationToken ct = default)
    {
        var keep = new List<ScripRow>();
        await foreach (var r in JsonSerializer.DeserializeAsyncEnumerable<ScripRow>(s, cancellationToken: ct))
            if (r is { Exchange: "MCX", InstrumentType: "FUTCOM" }) keep.Add(r);
        return keep;
    }
}
