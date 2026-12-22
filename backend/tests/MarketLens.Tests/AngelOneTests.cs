using System.Net;
using System.Text;
using System.Text.Json;
using MarketLens.AngelOne;
using MarketLens.Core;

namespace MarketLens.Tests;

internal sealed class FakeHandler(Func<HttpRequestMessage, string, HttpResponseMessage> respond) : HttpMessageHandler
{
    public List<(string Path, string Body, HttpRequestMessage Req)> Calls { get; } = [];
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
        lock (Calls) Calls.Add((request.RequestUri!.AbsolutePath, body, request));
        return respond(request, body);
    }
}

public class AngelOneTests
{
    private const string Pin = "4321-SECRET-PIN";
    private const string ApiKey = "api-key-SECRET";
    private static readonly AngelOneOptions Opt = new(ApiKey, "A12345", Pin, "JBSWY3DPEHPK3PXP");

    private static string Jwt(DateTimeOffset exp)
    {
        static string B(string s) => Convert.ToBase64String(Encoding.UTF8.GetBytes(s)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return B("{\"alg\":\"HS256\"}") + "." + B($"{{\"exp\":{exp.ToUnixTimeSeconds()}}}") + ".sig";
    }

    private static HttpResponseMessage Json(string json, HttpStatusCode code = HttpStatusCode.OK) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private static string LoginOk(DateTimeOffset exp) =>
        $"{{\"status\":true,\"message\":\"SUCCESS\",\"errorcode\":\"\",\"data\":{{\"jwtToken\":\"{Jwt(exp)}\",\"refreshToken\":\"r\",\"feedToken\":\"f\"}}}}";

    private static (AngelOneClient Client, AngelOneSession Session, FakeHandler Fake) Build(
        Func<HttpRequestMessage, string, HttpResponseMessage> candleResponder, TimeProvider? time = null)
    {
        var tp = time ?? TimeProvider.System;
        var fake = new FakeHandler((req, body) => req.RequestUri!.AbsolutePath.Contains("loginByPassword")
            ? Json(LoginOk(tp.GetUtcNow().AddHours(10))) : candleResponder(req, body));
        var http = new HttpClient(fake);
        var session = new AngelOneSession(http, Opt, tp);
        return (new AngelOneClient(http, session, Opt, TimeSpan.Zero, tp), session, fake);
    }

    // ---- options ----------------------------------------------------------------------------------------------

    [Fact]
    public void Missing_credentials_are_named_but_never_echoed()
    {
        var ex = Assert.Throws<InvalidOperationException>(() =>
            AngelOneOptions.FromEnvironment(n => n == AngelOneOptions.EnvClientCode ? "A1" : null));
        Assert.Contains(AngelOneOptions.EnvApiKey, ex.Message);
        Assert.Contains(AngelOneOptions.EnvPin, ex.Message);
        Assert.DoesNotContain("A1", ex.Message.Replace("MARKETLENS_ANGEL_CLIENT_CODE", ""));
    }

    [Fact]
    public void Options_hide_every_secret_when_printed_and_clean_the_totp_secret()
    {
        var o = AngelOneOptions.FromEnvironment(n => n switch
        {
            AngelOneOptions.EnvApiKey => ApiKey, AngelOneOptions.EnvClientCode => "A12345",
            AngelOneOptions.EnvPin => Pin, AngelOneOptions.EnvTotpSecret => "jbsw y3dp-ehpk 3pxp", _ => null,
        });
        var text = o.ToString();
        Assert.DoesNotContain(Pin, text); Assert.DoesNotContain(ApiKey, text); Assert.DoesNotContain("JBSW", text);
        Assert.Equal("JBSWY3DPEHPK3PXP", o.TotpSecret);
    }

    // ---- login ------------------------------------------------------------------------------------------------

    [Fact]
    public async Task Login_sends_the_expected_request_and_reuses_the_token_until_near_expiry()
    {
        var fake = new FakeHandler((_, _) => Json(LoginOk(DateTimeOffset.UtcNow.AddHours(10))));
        var s = new AngelOneSession(new HttpClient(fake), Opt);
        var a = await s.GetJwtAsync(); var b = await s.GetJwtAsync();

        Assert.Equal(a, b);
        Assert.Equal(1, s.LoginCount);
        var (path, body, req) = Assert.Single(fake.Calls);
        Assert.EndsWith("/user/v1/loginByPassword", path);
        using var doc = JsonDocument.Parse(body);
        Assert.Equal("A12345", doc.RootElement.GetProperty("clientcode").GetString());
        Assert.Matches(@"^\d{6}$", doc.RootElement.GetProperty("totp").GetString()!);
        Assert.Equal(ApiKey, req.Headers.GetValues("X-PrivateKey").Single());
        Assert.True(s.ExpiresAt > DateTimeOffset.UtcNow.AddHours(9));   // from the token's own exp claim
    }

    [Fact]
    public async Task Many_callers_at_once_cause_exactly_one_login()
    {
        var fake = new FakeHandler((_, _) => Json(LoginOk(DateTimeOffset.UtcNow.AddHours(10))));
        var s = new AngelOneSession(new HttpClient(fake), Opt);
        await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => s.GetJwtAsync()));
        Assert.Equal(1, s.LoginCount);
    }

    [Fact]
    public async Task A_rejected_login_reports_the_reason_without_leaking_secrets()
    {
        var fake = new FakeHandler((_, _) => Json("{\"status\":false,\"message\":\"Invalid totp\",\"errorcode\":\"AB1050\",\"data\":null}"));
        var ex = await Assert.ThrowsAsync<AngelOneException>(() => new AngelOneSession(new HttpClient(fake), Opt).GetJwtAsync());
        Assert.Contains("Invalid totp", ex.Message);
        foreach (var secret in new[] { Pin, ApiKey, "JBSWY3DPEHPK3PXP" }) Assert.DoesNotContain(secret, ex.ToString());
    }

    [Fact]
    public void Token_expiry_is_read_from_the_jwt_and_garbage_gives_null()
    {
        var exp = new DateTimeOffset(2026, 12, 22, 3, 0, 0, TimeSpan.Zero);
        Assert.Equal(exp, AngelOneSession.ExpiryFromJwt(Jwt(exp)));
        Assert.Null(AngelOneSession.ExpiryFromJwt("not-a-jwt"));
        Assert.Null(AngelOneSession.ExpiryFromJwt("a.@@@.c"));
    }

    // ---- candles ----------------------------------------------------------------------------------------------

    private const string Rows =
        "{\"status\":true,\"message\":\"SUCCESS\",\"errorcode\":\"\",\"data\":[" +
        "[\"2026-12-21T09:15:00+05:30\",25730.15,25735.0,25700.0,25710.5,1000]," +
        "[\"2026-12-21T09:16:00+05:30\",25710.5,25720.0,25705.0,25715.0,2000]," +
        "[\"bad\",1,2,3,4,5]]}";

    [Fact]
    public async Task Candles_with_an_offset_become_the_right_utc_instant_and_bad_rows_are_counted()
    {
        var (client, _, fake) = Build((_, _) => Json(Rows));
        var r = await client.GetCandlesAsync("NSE", "99926000", AngelInterval.OneMinute, new(2026, 12, 21, 9, 15, 0), new(2026, 12, 21, 15, 30, 0));

        Assert.Equal(AngelResultKind.Ok, r.Kind);
        Assert.Equal(2, r.Candles.Count);
        Assert.Equal(1, r.SkippedRows);
        Assert.Equal(new DateTimeOffset(2026, 12, 21, 3, 45, 0, TimeSpan.Zero), r.Candles[0].Start);   // 09:15 IST
        var call = fake.Calls.Last();
        Assert.EndsWith("/historical/v1/getCandleData", call.Path);
        using var doc = JsonDocument.Parse(call.Body);
        Assert.Equal("2026-12-21 09:15", doc.RootElement.GetProperty("fromdate").GetString());
        Assert.Equal("Bearer", call.Req.Headers.Authorization!.Scheme);
    }

    [Fact]
    public void A_timestamp_without_an_offset_is_read_as_ist_not_as_the_machine_timezone()
    {
        using var doc = JsonDocument.Parse("[\"2026-12-21T09:15:00\",1,2,1,2,3]");
        Assert.True(AngelOneClient.TryParseRow(doc.RootElement, out var c));
        Assert.Equal(new DateTimeOffset(2026, 12, 21, 3, 45, 0, TimeSpan.Zero), c.Start);
    }

    [Fact]
    public async Task No_data_is_Empty_but_an_error_is_never_Empty()
    {
        var (empty, _, _) = Build((_, _) => Json("{\"status\":true,\"message\":\"SUCCESS\",\"errorcode\":\"\",\"data\":[]}"));
        Assert.Equal(AngelResultKind.Empty, (await empty.GetCandlesAsync("NSE", "1", "ONE_DAY", new(2026, 12, 19), new(2026, 12, 20))).Kind);

        var (bad, _, _) = Build((_, _) => Json("{\"status\":false,\"message\":\"Something broke\",\"errorcode\":\"AB1004\",\"data\":null}"));
        await Assert.ThrowsAsync<AngelOneException>(() => bad.GetCandlesAsync("NSE", "1", "ONE_DAY", new(2026, 12, 19), new(2026, 12, 20)));

        var (http500, _, _) = Build((_, _) => Json("", HttpStatusCode.InternalServerError));
        var ex = await Assert.ThrowsAsync<AngelOneException>(() => http500.GetCandlesAsync("NSE", "1", "ONE_DAY", new(2026, 12, 19), new(2026, 12, 20)));
        Assert.True(ex.Transient);
    }

    [Fact]
    public async Task An_expired_token_triggers_one_new_login_and_one_retry()
    {
        var first = true;
        var (client, session, fake) = Build((_, _) =>
        {
            if (first) { first = false; return Json("{\"status\":false,\"message\":\"Invalid Token\",\"errorcode\":\"AG8001\"}", HttpStatusCode.Unauthorized); }
            return Json(Rows);
        });
        var r = await client.GetCandlesAsync("NSE", "99926000", AngelInterval.OneMinute, new(2026, 12, 21, 9, 15, 0), new(2026, 12, 21, 15, 30, 0));
        Assert.Equal(2, r.Candles.Count);
        Assert.Equal(2, session.LoginCount);
        Assert.Equal(2, fake.Calls.Count(c => c.Path.EndsWith("getCandleData")));
    }

    [Fact]
    public async Task A_token_rejected_twice_stops_instead_of_looping()
    {
        var (client, _, fake) = Build((_, _) => Json("{\"status\":false,\"message\":\"Invalid Token\",\"errorcode\":\"AG8001\"}", HttpStatusCode.Unauthorized));
        var ex = await Assert.ThrowsAsync<AngelOneException>(() => client.GetCandlesAsync("NSE", "1", "ONE_DAY", new(2026, 12, 19), new(2026, 12, 20)));
        Assert.True(ex.AuthExpired);
        Assert.Equal(2, fake.Calls.Count(c => c.Path.EndsWith("getCandleData")));
    }

    [Fact]
    public async Task Quotes_expose_the_previous_close_for_every_requested_token()
    {
        var json = "{\"status\":true,\"data\":{\"fetched\":[{\"exchange\":\"BSE\",\"symbolToken\":\"99919000\",\"ltp\":83277.82," +
                   "\"open\":83613.89,\"high\":83802.17,\"low\":83109.14,\"close\":83654.40,\"netChange\":-376.58,\"percentChange\":-0.45}]}}";
        var (client, _, fake) = Build((_, _) => Json(json));
        var q = Assert.Single(await client.GetQuotesAsync(new Dictionary<string, string[]> { ["BSE"] = ["99919000"] }));
        Assert.Equal(83654.40m, q.PreviousClose);
        Assert.Equal(-376.58m, q.NetChange);
        Assert.Contains("\"mode\":\"FULL\"", fake.Calls.Last().Body);
    }

    // ---- history fetcher ----------------------------------------------------------------------------------------

    [Fact]
    public async Task A_long_range_is_split_into_api_sized_chunks_and_overlaps_are_removed()
    {
        var (client, _, fake) = Build((_, _) => Json(Rows));   // every chunk returns the same two candles
        var f = new AngelHistoryFetcher(client, (_, _) => Task.CompletedTask);
        var o = await f.FetchAsync("NSE", "99926000", AngelInterval.OneMinute, new(2026, 10, 1), new(2026, 12, 10));

        Assert.Equal(3, o.Chunks);                                // 70 days / 30-day limit
        Assert.Equal(3, fake.Calls.Count(c => c.Path.EndsWith("getCandleData")));
        Assert.Equal(2, o.Candles.Count);                         // identical timestamps collapse to one each
        Assert.True(o.Complete);
    }

    [Fact]
    public async Task A_chunk_that_keeps_failing_is_reported_and_the_other_chunks_survive()
    {
        var n = 0;
        var (client, _, _) = Build((_, _) => ++n is >= 2 and <= 5   // second chunk fails on all 4 attempts
            ? Json("", HttpStatusCode.InternalServerError) : Json(Rows));
        var f = new AngelHistoryFetcher(client, (_, _) => Task.CompletedTask);
        var o = await f.FetchAsync("NSE", "99926000", AngelInterval.OneMinute, new(2026, 10, 1), new(2026, 12, 10));

        var failed = Assert.Single(o.Failed);
        Assert.Equal(new DateTime(2026, 10, 31), failed.FromIst);
        Assert.Contains("HTTP 500", failed.Reason);
        Assert.False(o.Complete);
        Assert.NotEmpty(o.Candles);                                // chunks 1 and 3 were kept
    }

    [Fact]
    public async Task A_403_is_retried_with_a_longer_pause_because_it_is_usually_a_rate_limit()
    {
        var n = 0;
        var delays = new List<TimeSpan>();
        var (client, _, _) = Build((_, _) => ++n == 1 ? Json("", HttpStatusCode.Forbidden) : Json(Rows));
        var f = new AngelHistoryFetcher(client, (t, _) => { delays.Add(t); return Task.CompletedTask; });
        var o = await f.FetchAsync("NSE", "99926000", AngelInterval.OneMinute, new(2026, 12, 21), new(2026, 12, 22));
        Assert.True(o.Complete);
        Assert.Equal(TimeSpan.FromSeconds(10), Assert.Single(delays));
    }

    [Fact]
    public async Task A_transient_failure_is_retried_and_then_succeeds()
    {
        var n = 0;
        var delays = new List<TimeSpan>();
        var (client, _, _) = Build((_, _) => ++n == 1 ? Json("", HttpStatusCode.TooManyRequests) : Json(Rows));
        var f = new AngelHistoryFetcher(client, (t, _) => { delays.Add(t); return Task.CompletedTask; });
        var o = await f.FetchAsync("NSE", "99926000", AngelInterval.OneMinute, new(2026, 12, 21), new(2026, 12, 22));
        Assert.True(o.Complete);
        Assert.Equal([TimeSpan.FromSeconds(1)], delays);
    }

    [Fact]
    public async Task A_non_transient_error_is_not_retried()
    {
        var n = 0;
        var (client, _, _) = Build((_, _) => { n++; return Json("{\"status\":false,\"message\":\"Invalid symboltoken\",\"errorcode\":\"AB1007\"}"); });
        var o = await new AngelHistoryFetcher(client, (_, _) => Task.CompletedTask)
            .FetchAsync("NSE", "0", AngelInterval.OneDay, new(2026, 12, 1), new(2026, 12, 22));
        Assert.Equal(1, n);
        Assert.Contains("Invalid symboltoken", Assert.Single(o.Failed).Reason);
    }

    // ---- comparison -------------------------------------------------------------------------------------------

    [Fact]
    public void Comparison_reports_differences_and_gaps_without_changing_anything()
    {
        var d = new DateOnly(2026, 12, 21);
        var official = new[] { new DailyRecord(d, 25730.15m, 25761.15m, 25532.85m, 25562.55m), new DailyRecord(d.AddDays(-3), 1, 3, 1, 2) };
        var angel = new[] { new DailyRecord(d, 25730.15m, 25761.15m, 25532.85m, 25553.70m), new DailyRecord(d.AddDays(1), 1, 3, 1, 2) };
        var r = DailyComparison.Compare(official, angel);

        var diff = Assert.Single(r.Differences);
        Assert.Equal(DailyField.Close, diff.Field);
        Assert.Equal(-8.85m, diff.Delta);
        Assert.Equal([d.AddDays(-3)], r.MissingInOther);
        Assert.Equal([d.AddDays(1)], r.MissingInReference);
        Assert.Equal(0, r.Matched);
        Assert.Equal(25562.55m, official[0].Close);   // inputs untouched
    }
}
