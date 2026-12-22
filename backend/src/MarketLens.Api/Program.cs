using MarketLens.AngelOne;
using MarketLens.Api;
using MarketLens.Core;
using MarketLens.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);

var connection = builder.Configuration[Db.ConnectionEnv]
    ?? throw new InvalidOperationException($"Set {Db.ConnectionEnv} to a Postgres connection string.");
builder.Services.AddDbContext<MarketLensDb>(o => o.UseNpgsql(connection));
builder.Services.AddHttpClient("morning", c => c.Timeout = TimeSpan.FromSeconds(120));
builder.Services.AddHttpClient("angel", c => c.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddSingleton<CommodityService>();
builder.Services.AddSingleton<McxHistory>();
builder.Services.AddSingleton<QuoteService>();
builder.Services.AddSingleton<LiveTicks>();
if (builder.Configuration["MARKETLENS_SCHEDULER"] != "off") { builder.Services.AddHostedService<MorningScheduler>(); builder.Services.AddHostedService<LiveCandleSync>(); builder.Services.AddHostedService<AngelTickFeed>(); }

var app = builder.Build();

// One machine, one user: bring the schema up to date at start so a deploy needs no separate migration step.
if (app.Configuration["MARKETLENS_AUTO_MIGRATE"] != "off")
{
    await using var scope = app.Services.CreateAsyncScope();
    await scope.ServiceProvider.GetRequiredService<MarketLensDb>().Database.MigrateAsync();
}

// The frontend is plain files. Serving them from the same origin as the API means no CORS and no second web server inside the app.
var frontend = app.Configuration["MARKETLENS_FRONTEND_DIR"];
if (!string.IsNullOrEmpty(frontend) && Directory.Exists(frontend))
{
    var files = new PhysicalFileProvider(Path.GetFullPath(frontend));
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
    // Always revalidate: a browser must not keep running an old app.js after a deploy.
    app.UseStaticFiles(new StaticFileOptions { FileProvider = files, OnPrepareResponse = c => c.Context.Response.Headers.CacheControl = "no-cache" });
}

var api = app.MapGroup("/api");

api.MapGet("/health", async (MarketLensDb db, CancellationToken ct) =>
    await db.Database.CanConnectAsync(ct) ? Results.Ok(new { status = "ok" }) : Results.StatusCode(503));

// Levels for a prep date. Returns the stored morning snapshot when there is one; otherwise computes from the stored records.
api.MapGet("/prep", async (MarketLensDb db, string? date, CancellationToken ct) =>
{
    var prepDate = date is null ? DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5)) : DateOnly.TryParseExact(date, "yyyy-MM-dd", out var d) ? d : (DateOnly?)null;
    if (prepDate is null) return Results.BadRequest(new { error = "date must be yyyy-MM-dd" });

    var items = new List<object>();
    foreach (var inst in Instrument.All)
    {
        var snap = await PrepBuilder.LatestSnapshotAsync(db, inst.Code, prepDate.Value, ct);
        if (snap is not null) { items.Add(new { instrument = inst.Code, source = "snapshot", prep = snap }); continue; }
        var live = await PrepBuilder.BuildAsync(db, inst, prepDate.Value, ct: ct);
        items.Add(live.Payload is not null
            ? new { instrument = inst.Code, source = "computed", prep = (object?)live.Payload, problem = (string?)null }
            : new { instrument = inst.Code, source = "none", prep = (object?)null, problem = live.Problem });
    }
    return Results.Ok(new { prepDate, items });
});

// The same JSON the page reads from frontend/data when it is served as plain files.
api.MapGet("/data/{code}", async (MarketLensDb db, string code, string? before, CancellationToken ct) =>
{
    var inst = Instrument.Find(code);
    if (inst is null) return Results.NotFound(new { error = "unknown instrument" });
    DateOnly? cutoff = null;
    if (before is not null)
    {
        if (!DateOnly.TryParseExact(before, "yyyy-MM-dd", out var b)) return Results.BadRequest(new { error = "before must be yyyy-MM-dd" });
        cutoff = b;
    }
    return Results.Text(await FrontendExport.BuildJsonAsync(db, inst, cutoff, ct), "application/json");
});

// Server-sent events: every price change from the Angel One WebSocket, with the minute candle that is still forming.
api.MapGet("/stream", async (HttpContext http, LiveTicks ticks, CancellationToken ct) =>
{
    http.Response.Headers.ContentType = "text/event-stream";
    http.Response.Headers.CacheControl = "no-cache";
    http.Response.Headers["X-Accel-Buffering"] = "no";
    long seen = 0; var lastWrite = DateTime.UtcNow;
    while (!ct.IsCancellationRequested)
    {
        var json = ticks.Changes(seen);
        if (json is not null)
        {
            seen = ticks.Version;
            await http.Response.WriteAsync($"data: {json}\n\n", ct); await http.Response.Body.FlushAsync(ct); lastWrite = DateTime.UtcNow;
        }
        else if (DateTime.UtcNow - lastWrite > TimeSpan.FromSeconds(15))
        {
            await http.Response.WriteAsync(": keep-alive\n\n", ct); await http.Response.Body.FlushAsync(ct); lastWrite = DateTime.UtcNow;
        }
        try { await Task.Delay(250, ct); } catch (OperationCanceledException) { break; }
    }
});

// The completed minutes of one session, for the live chart.
api.MapGet("/live/{code}", async (MarketLensDb db, LiveTicks ticks, string code, string? date, CancellationToken ct) =>
{
    var inst = Instrument.Find(code);
    if (inst is null) return Results.NotFound(new { error = "unknown instrument" });
    if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", out var d)) return Results.BadRequest(new { error = "date must be yyyy-MM-dd" });
    return Results.Text(await FrontendExport.BuildSessionJsonAsync(db, inst, d, ct, ticks.ClosedMinutes(inst.Code, d)), "application/json");
});

// Pre-open and opening observations with their exchange timestamps. The page uses these (and only these) to judge whether an
// indicative price has settled; the time this request was served proves nothing about freshness and is not sent.
api.MapGet("/preopen/{code}", (LiveTicks ticks, string code, string? date) =>
{
    var inst = Instrument.Find(code);
    if (inst is null) return Results.NotFound(new { error = "unknown instrument" });
    var d = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
    if (date is not null && !DateOnly.TryParseExact(date, "yyyy-MM-dd", out d)) return Results.BadRequest(new { error = "date must be yyyy-MM-dd" });
    var obs = ticks.Observations(inst.Code, d);
    return Results.Ok(new { code = inst.Code, date = d.ToString("yyyy-MM-dd"), observations = obs.Select(o => new { t = o.T, p = o.P, st = o.Stamped }) });
});

// First and last day with an official NIFTY 50 daily record: the range the date picker can offer.
api.MapGet("/range", async (MarketLensDb db, CancellationToken ct) =>
{
    var q = db.DailyBars.Where(d => d.Instrument == "NIFTY50" && d.Source == Sources.NseIndexClose);
    var first = await q.MinAsync(d => (DateOnly?)d.TradingDate, ct);
    var last = await q.MaxAsync(d => (DateOnly?)d.TradingDate, ct);
    return Results.Ok(new { first, last });
});

// Gold or Crude Oil history (daily and recent one-minute candles) from Angel One for the contract trading now. Same shape as /data/{code}.
api.MapGet("/mcx/{code}", async (McxHistory mcx, string code, CancellationToken ct) =>
{
    code = code.ToUpperInvariant();
    if (code is not ("GOLD" or "CRUDEOIL")) return Results.NotFound(new { error = "unknown commodity" });
    try
    {
        var json = await mcx.GetAsync(code, ct);
        return json is null ? Results.NotFound(new { error = "no data from Angel One yet" }) : Results.Text(json, "application/json");
    }
    catch (Exception) { return Results.StatusCode(503); }
});

api.MapGet("/quotes", async (QuoteService quotes, CancellationToken ct) =>
{
    if (!quotes.Configured) return Results.Json(new { error = "Angel One is not configured on this server." }, statusCode: 503);
    try { return Results.Ok(await quotes.GetAsync(ct)); }
    catch (AngelOneException ex) { return Results.Json(new { error = ex.Message, transient = ex.Transient }, statusCode: 502); }
});

// Latest status of the morning job: is there a snapshot for today, and when was it made.
api.MapGet("/morning/status", async (MarketLensDb db, CancellationToken ct) =>
{
    var today = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
    var rows = await db.PrepSnapshots.Where(s => s.PrepDate == today).GroupBy(s => s.Instrument)
        .Select(g => new { instrument = g.Key, lastRunUtc = g.Max(s => s.CreatedUtc) }).ToListAsync(ct);
    return Results.Ok(new { date = today, snapshots = rows });
});

app.Run();

public partial class Program;
