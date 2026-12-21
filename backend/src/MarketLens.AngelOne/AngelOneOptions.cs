namespace MarketLens.AngelOne;

/// <summary>
/// Angel One SmartAPI credentials. They come ONLY from environment variables, are never written to a file,
/// and ToString() hides every secret so a log line or exception can never leak them.
/// </summary>
public sealed record AngelOneOptions(
    string ApiKey, string ClientCode, string Pin, string TotpSecret,
    string LocalIp = "127.0.0.1", string PublicIp = "127.0.0.1", string Mac = "AA:BB:CC:DD:EE:FF")
{
    public const string BaseUrl = "https://apiconnect.angelone.in";

    public const string EnvApiKey = "MARKETLENS_ANGEL_API_KEY";
    public const string EnvClientCode = "MARKETLENS_ANGEL_CLIENT_CODE";
    public const string EnvPin = "MARKETLENS_ANGEL_PIN";
    public const string EnvTotpSecret = "MARKETLENS_ANGEL_TOTP_SECRET";

    public static AngelOneOptions FromEnvironment(Func<string, string?>? get = null)
    {
        get ??= Environment.GetEnvironmentVariable;
        var missing = new[] { EnvApiKey, EnvClientCode, EnvPin, EnvTotpSecret }
            .Where(n => string.IsNullOrWhiteSpace(get(n))).ToList();
        if (missing.Count > 0)
            throw new InvalidOperationException("Angel One credentials are not set. Missing environment variables: " + string.Join(", ", missing));

        return new AngelOneOptions(
            get(EnvApiKey)!.Trim(), get(EnvClientCode)!.Trim(), get(EnvPin)!.Trim(),
            // Authenticator apps show the secret in groups; spaces and case are not part of the key.
            get(EnvTotpSecret)!.Replace(" ", "").Replace("-", "").Trim().ToUpperInvariant(),
            get("MARKETLENS_ANGEL_LOCAL_IP") ?? "127.0.0.1",
            get("MARKETLENS_ANGEL_PUBLIC_IP") ?? "127.0.0.1",
            get("MARKETLENS_ANGEL_MAC") ?? "AA:BB:CC:DD:EE:FF");
    }

    public override string ToString() => $"AngelOneOptions(client {Mask(ClientCode)}, secrets hidden)";

    private static string Mask(string s) => s.Length <= 2 ? "**" : s[..1] + new string('*', s.Length - 2) + s[^1];
}

/// <summary>Raised for login or API failures. The message never contains credentials or tokens.</summary>
public sealed class AngelOneException(string message, bool transient = false, bool authExpired = false) : Exception(message)
{
    /// <summary>Worth retrying later (rate limit, server error, network).</summary>
    public bool Transient { get; } = transient;
    /// <summary>The token was rejected: log in again.</summary>
    public bool AuthExpired { get; } = authExpired;
}
