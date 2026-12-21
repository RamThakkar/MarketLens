using System.Net;
using MarketLens.Core;

namespace MarketLens.Data;

public enum NseFetchOutcome { Found, NoFile, Failed }

public sealed record NseFileResult(NseFetchOutcome Outcome, string? Csv, string? Detail);
public sealed record NseFetchResult(NseFetchOutcome Outcome, DailyRecord? Record, string? Detail);

/// <summary>
/// Downloads NSE's end-of-day index file for one date. 404 = NSE published no file (holiday or not yet out);
/// any other failure is reported as Failed so a network problem can never be mistaken for a holiday.
/// One file holds every NSE index, so it is downloaded once and parsed per instrument.
/// </summary>
public sealed class NseCloseClient(HttpClient http)
{
    public const string BaseUrl = "https://archives.nseindia.com/content/indices/";

    public async Task<NseFileResult> FetchFileAsync(DateOnly date, CancellationToken ct = default)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, BaseUrl + NseIndexClose.FileName(date));
            req.Headers.UserAgent.ParseAdd("Mozilla/5.0 (compatible; MarketLens/1.0)");
            using var resp = await http.SendAsync(req, ct);

            if (resp.StatusCode == HttpStatusCode.NotFound)
                return new(NseFetchOutcome.NoFile, null, "NSE has no index file for this date (holiday, weekend or not published yet).");
            if (!resp.IsSuccessStatusCode)
                return new(NseFetchOutcome.Failed, null, $"HTTP {(int)resp.StatusCode}.");

            return new(NseFetchOutcome.Found, await resp.Content.ReadAsStringAsync(ct), null);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return new(NseFetchOutcome.Failed, null, ex.Message);
        }
    }

    public static NseFetchResult Extract(NseFileResult file, DateOnly date, Instrument instrument)
    {
        if (instrument.NseIndexName is null)
            return new(NseFetchOutcome.Failed, null, $"{instrument.Name} is not an NSE index.");
        if (file.Outcome != NseFetchOutcome.Found) return new(file.Outcome, null, file.Detail);
        try
        {
            var (record, swapped) = NseIndexClose.ParseIndexDetailed(file.Csv!, date, instrument.NseIndexName);
            return record is null
                ? new(NseFetchOutcome.Failed, null, $"File downloaded but has no {instrument.NseIndexName} row.")
                : new(NseFetchOutcome.Found, record, swapped ? "NSE printed the date as MM-DD-YYYY; accepted because swapping gives the requested date." : null);
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException)
        {
            return new(NseFetchOutcome.Failed, null, ex.Message);
        }
    }
}
