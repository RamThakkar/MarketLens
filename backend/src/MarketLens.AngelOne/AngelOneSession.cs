using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using OtpNet;

namespace MarketLens.AngelOne;

/// <summary>
/// Holds one login. Concurrent callers share a single login (SemaphoreSlim), the expiry comes from the token's own
/// "exp" claim when it has one, and no response body is ever logged or included in an error message.
/// </summary>
public sealed class AngelOneSession(HttpClient http, AngelOneOptions options, TimeProvider? time = null)
{
    private const string LoginPath = "/rest/auth/angelbroking/user/v1/loginByPassword";
    private static readonly TimeSpan FallbackLifetime = TimeSpan.FromHours(1);
    private static readonly TimeSpan Margin = TimeSpan.FromMinutes(2);

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private string? _jwt, _feed;
    private DateTimeOffset _expiry;

    public int LoginCount { get; private set; }
    public DateTimeOffset ExpiresAt => _expiry;

    private bool Valid => !string.IsNullOrEmpty(_jwt) && _time.GetUtcNow() < _expiry - Margin;

    public async Task<string> GetJwtAsync(CancellationToken ct = default)
    {
        if (Valid) return _jwt!;
        await LoginAsync(force: false, ct);
        return _jwt!;
    }

    /// <summary>Feed token for the WebSocket (a later step). Logs in if needed.</summary>
    public async Task<string> GetFeedTokenAsync(CancellationToken ct = default)
    {
        await GetJwtAsync(ct);
        return _feed ?? throw new AngelOneException("Login succeeded but returned no feed token.");
    }

    /// <summary>Called when the API rejects the token, so the next call logs in again.</summary>
    public void Invalidate() { _jwt = null; }

    public async Task LoginAsync(bool force, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (!force && Valid) return; // another caller just logged in

            var totp = new Totp(Base32Encoding.ToBytes(options.TotpSecret), step: 30, totpSize: 6)
                .ComputeTotp(_time.GetUtcNow().UtcDateTime);

            using var req = new HttpRequestMessage(HttpMethod.Post, AngelOneOptions.BaseUrl + LoginPath);
            AngelHeaders.Apply(req, options);
            req.Content = new StringContent(
                JsonSerializer.Serialize(new { clientcode = options.ClientCode, password = options.Pin, totp }),
                Encoding.UTF8, "application/json");

            using var resp = await SendAsync(req, ct);
            var body = await resp.Content.ReadAsStringAsync(ct);

            if (!resp.IsSuccessStatusCode)
                throw new AngelOneException($"Login failed: HTTP {(int)resp.StatusCode}.", transient: (int)resp.StatusCode >= 500 || (int)resp.StatusCode == 429);

            using var doc = ParseOrThrow(body);
            var root = doc.RootElement;
            if (!AngelJson.IsOk(root))
                throw new AngelOneException("Login rejected: " + AngelJson.ErrorText(root));
            if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
                throw new AngelOneException("Login response had no data section.");

            var jwt = data.TryGetProperty("jwtToken", out var j) ? j.GetString() : null;
            if (string.IsNullOrEmpty(jwt)) throw new AngelOneException("Login succeeded but returned no access token.");
            _jwt = jwt;
            _feed = data.TryGetProperty("feedToken", out var f) ? f.GetString() : null;
            _expiry = ExpiryFromJwt(jwt) ?? _time.GetUtcNow() + FallbackLifetime;
            LoginCount++;
        }
        finally { _gate.Release(); }
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
    {
        try { return await http.SendAsync(req, ct); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            // The message of a network exception contains no credentials; the request body is not included.
            throw new AngelOneException("Login request failed: " + ex.GetType().Name, transient: true);
        }
    }

    private static JsonDocument ParseOrThrow(string body)
    {
        try { return JsonDocument.Parse(body); }
        catch (JsonException) { throw new AngelOneException("Login response was not valid JSON."); }
    }

    /// <summary>Reads the "exp" claim (seconds since 1970) from a JWT without verifying it. Null when absent.</summary>
    public static DateTimeOffset? ExpiryFromJwt(string jwt)
    {
        try
        {
            var parts = jwt.Split('.');
            if (parts.Length < 2) return null;
            var p = parts[1].Replace('-', '+').Replace('_', '/');
            p = p.PadRight(p.Length + (4 - p.Length % 4) % 4, '=');
            using var doc = JsonDocument.Parse(Convert.FromBase64String(p));
            return doc.RootElement.TryGetProperty("exp", out var e) && e.TryGetInt64(out var secs)
                ? DateTimeOffset.FromUnixTimeSeconds(secs) : null;
        }
        catch (Exception ex) when (ex is FormatException or JsonException) { return null; }
    }
}

internal static class AngelHeaders
{
    /// <summary>Headers SmartAPI expects on every request. Built per request, never on a shared client.</summary>
    public static void Apply(HttpRequestMessage req, AngelOneOptions o, string? jwt = null)
    {
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        req.Headers.TryAddWithoutValidation("X-UserType", "USER");
        req.Headers.TryAddWithoutValidation("X-SourceID", "WEB");
        req.Headers.TryAddWithoutValidation("X-ClientLocalIP", o.LocalIp);
        req.Headers.TryAddWithoutValidation("X-ClientPublicIP", o.PublicIp);
        req.Headers.TryAddWithoutValidation("X-MACAddress", o.Mac);
        req.Headers.TryAddWithoutValidation("X-PrivateKey", o.ApiKey);
        if (jwt is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
    }
}

internal static class AngelJson
{
    /// <summary>SmartAPI answers {"status":true|false,"message":...,"errorcode":...,"data":...}.</summary>
    public static bool IsOk(JsonElement root) =>
        root.ValueKind == JsonValueKind.Object && root.TryGetProperty("status", out var s) &&
        (s.ValueKind == JsonValueKind.True || (s.ValueKind == JsonValueKind.String && bool.TryParse(s.GetString(), out var b) && b));

    public static string ErrorCode(JsonElement root) =>
        root.ValueKind == JsonValueKind.Object && root.TryGetProperty("errorcode", out var c) ? c.ToString() : "";

    public static string ErrorText(JsonElement root)
    {
        var msg = root.ValueKind == JsonValueKind.Object && root.TryGetProperty("message", out var m) ? m.ToString() : "no message";
        var code = ErrorCode(root);
        return code.Length > 0 ? $"{msg} ({code})" : msg;
    }
}
