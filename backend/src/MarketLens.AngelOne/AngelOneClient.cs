using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MarketLens.AngelOne;

public sealed record AngelCandle(DateTimeOffset Start, decimal Open, decimal High, decimal Low, decimal Close, long Volume);

public enum AngelResultKind { Ok, Empty }

/// <summary>Ok = candles returned. Empty = the API answered successfully with no data (holiday, nothing yet).
/// A failure is never returned as Empty: it throws AngelOneException.</summary>
public sealed record CandleResult(AngelResultKind Kind, IReadOnlyList<AngelCandle> Candles, int SkippedRows);

public sealed record AngelQuote(string Exchange, string SymbolToken, decimal? Ltp, decimal? Open, decimal? High,
    decimal? Low, decimal? PreviousClose, decimal? NetChange, decimal? PercentChange);

public static class AngelInterval
{
    public const string OneMinute = "ONE_MINUTE";
    public const string FiveMinute = "FIVE_MINUTE";
    public const string FifteenMinute = "FIFTEEN_MINUTE";
    public const string OneDay = "ONE_DAY";

    /// <summary>Longest range one request may cover. Taken from TradingCompanion's comments, NOT verified
    /// against Angel One's current documentation, so it is a setting and not a fact.</summary>
    public static int DefaultMaxDays(string interval) => interval switch
    {
        OneMinute or FiveMinute => 30,
        FifteenMinute => 200,
        OneDay => 2000,
        _ => 30,
    };
}

/// <summary>
/// Thin, defensive SmartAPI client. One shared rate limiter, one retry after an expired token, no body logging.
/// </summary>
public sealed class AngelOneClient(HttpClient http, AngelOneSession session, AngelOneOptions options,
    TimeSpan? minInterval = null, TimeProvider? time = null)
{
    private const string CandlePath = "/rest/secure/angelbroking/historical/v1/getCandleData";
    private const string QuotePath = "/rest/secure/angelbroking/market/v1/quote/";
    private static readonly Regex HasOffset = new(@"(Z|[+-]\d{2}:?\d{2})$", RegexOptions.Compiled);
    private static readonly TimeSpan Ist = TimeSpan.FromHours(5.5);

    private readonly SemaphoreSlim _rate = new(1, 1);
    private readonly TimeSpan _gap = minInterval ?? TimeSpan.FromMilliseconds(350); // 3 requests per second
    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private DateTimeOffset _last = DateTimeOffset.MinValue;

    public async Task<CandleResult> GetCandlesAsync(string exchange, string symbolToken, string interval,
        DateTime fromIst, DateTime toIst, CancellationToken ct = default)
    {
        var payload = JsonSerializer.Serialize(new
        {
            exchange,
            symboltoken = symbolToken,
            interval,
            fromdate = fromIst.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
            todate = toIst.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
        });
        using var doc = await PostAsync(CandlePath, payload, ct);
        var root = doc.RootElement;

        if (!root.TryGetProperty("data", out var data) || data.ValueKind == JsonValueKind.Null)
            return new(AngelResultKind.Empty, [], 0);
        if (data.ValueKind != JsonValueKind.Array)
            throw new AngelOneException("Candle response had an unexpected shape.");

        var candles = new List<AngelCandle>();
        var skipped = 0;
        foreach (var row in data.EnumerateArray())
        {
            if (TryParseRow(row, out var c)) candles.Add(c); else skipped++;
        }
        return new(candles.Count == 0 && skipped == 0 ? AngelResultKind.Empty : AngelResultKind.Ok, candles, skipped);
    }

    /// <summary>Market quotes. Mode FULL includes open, high, low and the previous close. Tokens grouped by exchange.</summary>
    public async Task<IReadOnlyList<AngelQuote>> GetQuotesAsync(IReadOnlyDictionary<string, string[]> exchangeTokens,
        string mode = "FULL", CancellationToken ct = default)
    {
        using var doc = await PostAsync(QuotePath, JsonSerializer.Serialize(new { mode, exchangeTokens }), ct);
        var list = new List<AngelQuote>();
        if (!doc.RootElement.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object ||
            !data.TryGetProperty("fetched", out var fetched) || fetched.ValueKind != JsonValueKind.Array)
            return list;

        foreach (var q in fetched.EnumerateArray())
            list.Add(new AngelQuote(Str(q, "exchange"), Str(q, "symbolToken"), Dec(q, "ltp"), Dec(q, "open"), Dec(q, "high"),
                Dec(q, "low"), Dec(q, "close"), Dec(q, "netChange"), Dec(q, "percentChange")));
        return list;
    }

    // ---- internals -------------------------------------------------------------------------------------------

    private async Task<JsonDocument> PostAsync(string path, string json, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            var jwt = await session.GetJwtAsync(ct);
            await WaitTurnAsync(ct);

            HttpResponseMessage resp;
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Post, AngelOneOptions.BaseUrl + path);
                AngelHeaders.Apply(req, options, jwt);
                req.Content = new StringContent(json, Encoding.UTF8, "application/json");
                resp = await http.SendAsync(req, ct);
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                throw new AngelOneException("Request failed: " + ex.GetType().Name, transient: true);
            }

            using (resp)
            {
                var code = (int)resp.StatusCode;
                var body = await resp.Content.ReadAsStringAsync(ct);

                JsonDocument? doc = null;
                try { doc = body.Length > 0 ? JsonDocument.Parse(body) : null; } catch (JsonException) { }

                var tokenRejected = code == 401 ||
                    (doc is not null && AngelJson.ErrorCode(doc.RootElement) is "AG8001" or "AG8002"); // invalid / expired token
                if (tokenRejected && attempt == 0)
                {
                    doc?.Dispose();
                    session.Invalidate();            // log in once more, then retry this request
                    continue;
                }
                if (tokenRejected)
                {
                    doc?.Dispose();
                    throw new AngelOneException("The access token was rejected after logging in again.", authExpired: true);
                }

                if (!resp.IsSuccessStatusCode)
                {
                    var detail = doc is null ? "" : " " + AngelJson.ErrorText(doc.RootElement);
                    doc?.Dispose();
                    throw new AngelOneException($"HTTP {code}.{detail}".TrimEnd(), transient: code == 429 || code == 403 || code >= 500);
                }
                if (doc is null) throw new AngelOneException("The response was not valid JSON.");
                if (!AngelJson.IsOk(doc.RootElement))
                {
                    var text = AngelJson.ErrorText(doc.RootElement);
                    doc.Dispose();
                    // "exceeding access rate" is a rate-limit message, worth retrying later.
                    throw new AngelOneException("Request rejected: " + text, transient: text.Contains("rate", StringComparison.OrdinalIgnoreCase));
                }
                return doc;
            }
        }
    }

    private async Task WaitTurnAsync(CancellationToken ct)
    {
        await _rate.WaitAsync(ct);
        try
        {
            var wait = _last + _gap - _time.GetUtcNow();
            if (wait > TimeSpan.Zero) await Task.Delay(wait, _time, ct);
            _last = _time.GetUtcNow();
        }
        finally { _rate.Release(); }
    }

    /// <summary>Row: [timestamp, open, high, low, close, volume]. A timestamp with no offset is read as IST,
    /// never as the machine's local time (the TradingCompanion code used DateTime.TryParse and shifted on UTC hosts).</summary>
    internal static bool TryParseRow(JsonElement row, out AngelCandle candle)
    {
        candle = default!;
        if (row.ValueKind != JsonValueKind.Array || row.GetArrayLength() < 5) return false;
        var a = row.EnumerateArray().ToArray();
        if (a[0].ValueKind != JsonValueKind.String) return false;
        var ts = a[0].GetString()!.Trim();

        DateTimeOffset start;
        if (HasOffset.IsMatch(ts))
        {
            if (!DateTimeOffset.TryParse(ts, CultureInfo.InvariantCulture, DateTimeStyles.None, out start)) return false;
        }
        else
        {
            if (!DateTime.TryParse(ts, CultureInfo.InvariantCulture, DateTimeStyles.None, out var wall)) return false;
            start = new DateTimeOffset(DateTime.SpecifyKind(wall, DateTimeKind.Unspecified), Ist);
        }

        if (!TryNum(a[1], out var o) || !TryNum(a[2], out var h) || !TryNum(a[3], out var l) || !TryNum(a[4], out var c)) return false;
        long vol = 0;
        if (a.Length > 5 && a[5].ValueKind == JsonValueKind.Number) a[5].TryGetInt64(out vol);
        candle = new AngelCandle(start.ToUniversalTime(), o, h, l, c, vol);
        return true;
    }

    private static bool TryNum(JsonElement e, out decimal v)
    {
        v = 0;
        return e.ValueKind == JsonValueKind.Number ? e.TryGetDecimal(out v)
            : e.ValueKind == JsonValueKind.String && decimal.TryParse(e.GetString(), NumberStyles.Number, CultureInfo.InvariantCulture, out v);
    }

    private static string Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) ? v.ToString() : "";
    private static decimal? Dec(JsonElement e, string name) => e.TryGetProperty(name, out var v) && TryNum(v, out var d) ? d : null;
}
