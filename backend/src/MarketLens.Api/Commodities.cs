using System.Text.Json;
using MarketLens.AngelOne;

namespace MarketLens.Api;

/// <summary>Finds the current MCX Gold and Crude Oil contracts from Angel One's public instrument master. Refreshed daily; a failed refresh keeps the last good answer.</summary>
public sealed class CommodityService(IHttpClientFactory httpFactory, ILogger<CommodityService> log)
{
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
            using var resp = await http.GetAsync(ScripMaster.Url, HttpCompletionOption.ResponseHeadersRead, ct);
            resp.EnsureSuccessStatusCode();
            await using var stream = await resp.Content.ReadAsStreamAsync(ct);
            var picked = CommodityPicker.Pick(await ScripMaster.ReadMcxFuturesAsync(stream, ct), today);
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
}
