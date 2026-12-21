using MarketLens.Core;

namespace MarketLens.Data;

public static class TechnovusSync
{
    /// <summary>
    /// Downloads the archive files that cover the months, keeps an untouched copy of each, and imports them.
    /// Returns the number of files that FAILED (a 404 is a month not published yet, not a failure).
    /// </summary>
    public static async Task<int> RunAsync(MarketLensDb db, HttpClient http, Instrument inst, DateOnly from, DateOnly to,
        string rawDir, Action<string, ImportResult?>? report = null, CancellationToken ct = default)
    {
        Directory.CreateDirectory(rawDir);
        var importer = new CandleImporter(db);
        var first = from < inst.FirstMinuteDate ? new DateOnly(inst.FirstMinuteDate.Year, inst.FirstMinuteDate.Month, 1) : from;
        var files = new List<(string Url, string Name)>();
        for (var m = first; m <= to; m = m.AddMonths(1))
        {
            var f = inst.TechnovusFile(m.Year, m.Month);
            if (!files.Contains(f)) files.Add(f);
        }

        int failed = 0;
        foreach (var (url, name) in files)
        {
            try
            {
                using var resp = await http.GetAsync(url, ct);
                if (resp.StatusCode == System.Net.HttpStatusCode.NotFound) { report?.Invoke($"{name}: not in the archive (not published yet).", null); continue; }
                if (!resp.IsSuccessStatusCode) { report?.Invoke($"{name}: FAILED HTTP {(int)resp.StatusCode}", null); failed++; continue; }
                var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
                await File.WriteAllBytesAsync(Path.Combine(rawDir, name), bytes, ct);
                report?.Invoke(name, await importer.ImportTechnovusAsync(inst.Code, name, bytes, ct));
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                report?.Invoke($"{name}: FAILED {ex.Message}", null); failed++;
            }
        }
        return failed;
    }
}
