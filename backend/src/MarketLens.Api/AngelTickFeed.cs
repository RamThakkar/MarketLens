using System.Buffers.Binary;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using MarketLens.AngelOne;
using MarketLens.Core;

namespace MarketLens.Api;

/// <summary>
/// Angel One SmartAPI WebSocket v2 (wss://smartapisocket.angelone.in/smart-stream), the same feed the Angel One app uses.
/// Subscribes to NIFTY 50 and Bank NIFTY (NSE) and Sensex (BSE) in Quote mode and hands every tick to LiveTicks.
/// Packet layout (little endian, as already working in TradingCompanion): byte 0 mode, byte 1 exchange, bytes 2-26 token,
/// 35-42 exchange time in epoch ms, 43-50 last price in paise. Runs only around the NSE session and reconnects with a growing pause.
/// The feed token and API key are used only to open the socket and are never logged.
/// </summary>
public sealed class AngelTickFeed(QuoteService quotes, CommodityService commodities, LiveTicks ticks, ILogger<AngelTickFeed> log) : BackgroundService
{
    private const string Url = "wss://smartapisocket.angelone.in/smart-stream";

    public static bool Wanted(DateTime nowUtc)
    {
        var ist = nowUtc.AddHours(5.5);
        if (ist.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return false;
        var t = ist.TimeOfDay;
        return t >= new TimeSpan(9, 0, 0) && t <= new TimeSpan(23, 59, 0);   // the indices stop at 15:30; MCX Gold and Crude Oil trade into the night
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (!quotes.Configured) { log.LogInformation("Tick feed is off: Angel One is not configured."); return; }
        var failures = 0;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                if (!Wanted(DateTime.UtcNow)) { failures = 0; await Task.Delay(TimeSpan.FromSeconds(30), stop); continue; }
                await RunOnceAsync(stop);
                failures = 0;
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { break; }
            catch (Exception ex)
            {
                failures++;
                log.LogWarning("Tick feed dropped ({Type}); retry {N}", ex.GetType().Name, failures);
            }
            try { await Task.Delay(TimeSpan.FromSeconds(Math.Min(5 * Math.Max(1, failures), 60)), stop); } catch (OperationCanceledException) { }
        }
    }

    private async Task RunOnceAsync(CancellationToken stop)
    {
        var (session, options) = await quotes.SessionAsync(stop);
        var feedToken = await session.GetFeedTokenAsync(stop);
        using var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri($"{Url}?clientCode={Uri.EscapeDataString(options.ClientCode)}&feedToken={Uri.EscapeDataString(feedToken)}&apiKey={Uri.EscapeDataString(options.ApiKey)}"), stop);

        var byToken = Instrument.All.ToDictionary(i => i.AngelOneToken, i => i.Code);
        var mcx = await commodities.GetAsync(stop);
        foreach (var c in mcx) byToken[c.Token] = c.Code;
        object Group(int type, string exchange) => new { exchangeType = type, tokens = Instrument.All.Where(i => i.Exchange == exchange).Select(i => i.AngelOneToken).ToArray() };
        var groups = new List<object> { Group(1, "NSE"), Group(3, "BSE") };
        if (mcx.Count > 0) groups.Add(new { exchangeType = 5, tokens = mcx.Select(c => c.Token).ToArray() });
        var sub = JsonSerializer.Serialize(new { action = 1, @params = new { mode = 2, tokenList = groups } });
        await ws.SendAsync(Encoding.UTF8.GetBytes(sub), WebSocketMessageType.Text, true, stop);
        log.LogInformation("Tick feed connected");

        var buf = new byte[4096];
        while (ws.State == WebSocketState.Open && Wanted(DateTime.UtcNow))
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(stop);
            cts.CancelAfter(TimeSpan.FromSeconds(45));   // no tick for 45 s during the session: reconnect
            var r = await ws.ReceiveAsync(buf, cts.Token);
            if (r.MessageType == WebSocketMessageType.Close) break;
            if (r.MessageType != WebSocketMessageType.Binary || r.Count < 51) continue;
            var end = Array.IndexOf(buf, (byte)0, 2, 25);
            var token = Encoding.ASCII.GetString(buf, 2, (end < 0 ? 27 : end) - 2);
            if (!byToken.TryGetValue(token, out var code)) continue;
            var ts = BinaryPrimitives.ReadInt64LittleEndian(buf.AsSpan(35, 8));
            var price = BinaryPrimitives.ReadInt64LittleEndian(buf.AsSpan(43, 8)) / 100m;
            if (price <= 0) continue;
            // A bad exchange time would put the candle in the wrong minute, so fall back to the server clock when it is far off.
            var at = ts > 0 ? DateTimeOffset.FromUnixTimeMilliseconds(ts) : DateTimeOffset.UtcNow;
            var stamped = ts > 0 && Math.Abs((at - DateTimeOffset.UtcNow).TotalMinutes) <= 10;
            if (!stamped) at = DateTimeOffset.UtcNow;
            ticks.OnTick(code, price, at, stamped);
        }
        if (ws.State == WebSocketState.Open) await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "done", CancellationToken.None);
    }
}
