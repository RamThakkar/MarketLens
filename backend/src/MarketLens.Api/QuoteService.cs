using MarketLens.AngelOne;
using MarketLens.Core;

namespace MarketLens.Api;

public sealed record QuoteDto(string Instrument, string Name, decimal? Ltp, decimal? Open, decimal? High, decimal? Low,
    decimal? PreviousClose, decimal? ChangePercent, DateTimeOffset AsOf, string? Contract = null);

/// <summary>
/// Live prices from Angel One. Only available when the MARKETLENS_ANGEL_* variables are set. Results are cached for a few
/// seconds so any number of open pages cost Angel One one request per interval.
/// </summary>
public sealed class QuoteService(IHttpClientFactory httpFactory, ILogger<QuoteService> log, CommodityService commodities)
{
    private static readonly TimeSpan Ttl = TimeSpan.FromSeconds(5);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private AngelOneClient? _client;
    private AngelOneSession? _session;
    private AngelOneOptions? _options;
    private IReadOnlyList<QuoteDto>? _cache;
    private DateTimeOffset _cachedAt;

    public bool Configured
    {
        get
        {
            try { AngelOneOptions.FromEnvironment(); return true; }
            catch (Exception) { return false; }
        }
    }

    /// <summary>The one shared Angel One client (one login for quotes and for the live candle sync).</summary>
    public async Task<AngelOneClient> ClientAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try { return EnsureClient(); }
        finally { _gate.Release(); }
    }

    /// <summary>The shared login and options, for the WebSocket feed (it needs the feed token and the API key).</summary>
    public async Task<(AngelOneSession Session, AngelOneOptions Options)> SessionAsync(CancellationToken ct)
    {
        await ClientAsync(ct);
        return (_session!, _options!);
    }

    private AngelOneClient EnsureClient()
    {
        if (_client is null)
        {
            var options = AngelOneOptions.FromEnvironment();
            var http = httpFactory.CreateClient("angel");
            _options = options;
            _session = new AngelOneSession(http, options);
            _client = new AngelOneClient(http, _session, options);
        }
        return _client;
    }

    public async Task<IReadOnlyList<QuoteDto>> GetAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (_cache is not null && DateTimeOffset.UtcNow - _cachedAt < Ttl) return _cache;
            EnsureClient();
            var tokens = Instrument.All.GroupBy(i => i.Exchange).ToDictionary(g => g.Key, g => g.Select(i => i.AngelOneToken).ToArray());
            var mcx = await commodities.GetAsync(ct);
            if (mcx.Count > 0) tokens["MCX"] = mcx.Select(c => c.Token).ToArray();
            var quotes = await _client!.GetQuotesAsync(tokens, ct: ct);
            var now = DateTimeOffset.UtcNow;
            _cache = Instrument.All.Select(i =>
            {
                var q = quotes.FirstOrDefault(x => x.SymbolToken == i.AngelOneToken);
                return new QuoteDto(i.Code, i.Name, q?.Ltp, q?.Open, q?.High, q?.Low, q?.PreviousClose, q?.PercentChange, now);
            }).Concat(mcx.Select(c =>
            {
                var q = quotes.FirstOrDefault(x => x.SymbolToken == c.Token);
                return new QuoteDto(c.Code, c.Name, q?.Ltp, q?.Open, q?.High, q?.Low, q?.PreviousClose, q?.PercentChange, now, c.Contract);
            })).ToList();
            _cachedAt = now;
            return _cache;
        }
        catch (AngelOneException ex)
        {
            log.LogWarning("Angel One quote failed (transient: {T})", ex.Transient);   // message may be rendered to the user, never the body
            throw;
        }
        finally { _gate.Release(); }
    }
}
