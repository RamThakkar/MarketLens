using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MarketLens.Api;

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

/// <summary>Finds the current MCX Gold and Crude Oil contracts from Angel One's public instrument master. Refreshed daily; a failed refresh keeps the last good answer.</summary>
public sealed class CommodityService(IHttpClientFactory httpFactory, ILogger<CommodityService> log)
{
    private const string Url = "https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json";
    private readonly SemaphoreSlim _gate = new(1, 1);
    private IReadOnlyList<Commodity> _cache = [];
    private DateOnly _day; private DateTime _failedAt = DateTime.MinValue;

    public IReadOnlyList<Commodity> Current => _cache;

    public async Task<IReadOnlyList<Commodity>> GetAsync(CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
        if (_cache.Count > 0 && _day == today) return _cache;
        if (DateTime.UtcNow - _failedAt < TimeSpan.FromMinutes(10)) return _cache;       // do not hammer the file after a failure
        await _gate.WaitAsync(ct);
        try
        {
            if (_cache.Count > 0 && _day == today) return _cache;
            var http = httpFactory.CreateClient("morning");
            using var resp = await http.GetAsync(Url, HttpCompletionOption.ResponseHeadersRead, ct);
            resp.EnsureSuccessStatusCode();
            await using var stream = await resp.Content.ReadAsStreamAsync(ct);
            var picked = CommodityPicker.Pick(await ReadAsync(stream, ct), today);
            if (picked.Count > 0) { _cache = picked; _day = today; log.LogInformation("MCX contracts: {C}", string.Join("; ", picked.Select(c => c.Code + " " + c.Symbol + " " + c.Expiry.ToString("yyyy-MM-dd")))); }
            else { _failedAt = DateTime.UtcNow; log.LogWarning("No MCX Gold or Crude Oil futures found in the instrument master."); }
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException && !ct.IsCancellationRequested)
        {
            _failedAt = DateTime.UtcNow; log.LogWarning("Instrument master not read ({Type})", ex.GetType().Name);
        }
        finally { _gate.Release(); }
        return _cache;
    }

    private static async Task<List<ScripRow>> ReadAsync(Stream s, CancellationToken ct)
    {
        var keep = new List<ScripRow>();                                                  // streamed: the whole file is never held in memory
        await foreach (var r in JsonSerializer.DeserializeAsyncEnumerable<ScripRow>(s, cancellationToken: ct))
            if (r is { Exchange: "MCX", InstrumentType: "FUTCOM" }) keep.Add(r);
        return keep;
    }
}
