using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace HeraldCompanion;

public enum SyncOutcome { Sent, NothingNew, NeedsSetup, KeyRejected, Offline, Failed }

public sealed record SyncResult(SyncOutcome Outcome, int Sent, string Message);

/// <summary>
/// Reads Herald.lua, sends entries the relay hasn't had yet, and remembers what was sent.
/// </summary>
public sealed class Sender
{
    private const int BatchSize = 200;

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(30) };
    private readonly SemaphoreSlim _gate = new(1, 1);

    // Sent entry IDs, per Herald.lua file.
    private Dictionary<string, HashSet<string>> _sent = LoadSent();

    public async Task<SyncResult> SyncAsync(Settings settings)
    {
        if (!settings.IsComplete) return new(SyncOutcome.NeedsSetup, 0, "Open Settings to finish setup");

        await _gate.WaitAsync();
        try
        {
            var files = HeraldFiles.FindHeraldFiles(settings.WowFolder).ToList();
            if (files.Count == 0)
            {
                return new(SyncOutcome.NothingNew, 0, "Waiting for Herald's first save (log out or /reload in game)");
            }

            var total = 0;
            foreach (var file in files)
            {
                var result = await SyncFileAsync(settings, file);
                if (result.Outcome is not (SyncOutcome.Sent or SyncOutcome.NothingNew)) return result;
                total += result.Sent;
            }
            SaveSent();
            return total > 0
                ? new(SyncOutcome.Sent, total, $"Sent {total} {(total == 1 ? "entry" : "entries")} at {DateTime.Now:HH:mm}")
                : new(SyncOutcome.NothingNew, 0, $"Up to date ({DateTime.Now:HH:mm})");
        }
        catch (Exception ex)
        {
            Log.Write("Sync failed: " + ex);
            return new(SyncOutcome.Failed, 0, "Something went wrong; see the log");
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<SyncResult> SyncFileAsync(Settings settings, string file)
    {
        List<Dictionary<string, object?>> entries;
        try
        {
            entries = HeraldFiles.ReadEntries(HeraldFiles.ReadShared(file));
        }
        catch (FormatException ex)
        {
            // The game may be mid-write; the next change or retry will pick it up.
            Log.Write($"Could not read {file}: {ex.Message}");
            return new(SyncOutcome.NothingNew, 0, "");
        }

        var key = Path.GetFullPath(file).ToLowerInvariant();
        if (!_sent.TryGetValue(key, out var sent)) _sent[key] = sent = new HashSet<string>();

        // Forget IDs that are no longer in the file (Herald keeps at most 2000).
        var present = entries.Select(e => (string)e["id"]!).ToHashSet();
        sent.IntersectWith(present);

        var pending = entries.Where(e => !sent.Contains((string)e["id"]!)).ToList();
        var count = 0;
        foreach (var batch in pending.Chunk(BatchSize))
        {
            var outcome = await PostAsync(settings, batch);
            if (outcome.Outcome != SyncOutcome.Sent) return outcome;
            foreach (var e in batch) sent.Add((string)e["id"]!);
            count += batch.Length;
            SaveSent();
        }
        if (count > 0) Log.Write($"Sent {count} entries from {file}");
        return new(count > 0 ? SyncOutcome.Sent : SyncOutcome.NothingNew, count, "");
    }

    private static async Task<SyncResult> PostAsync(Settings settings, IEnumerable<Dictionary<string, object?>> batch)
    {
        var body = JsonSerializer.Serialize(new { entries = batch });
        using var request = new HttpRequestMessage(HttpMethod.Post, RelayEndpoint(settings.RelayUrl, "/v1/entries"))
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.MemberKey);

        try
        {
            using var response = await Http.SendAsync(request);
            if (response.IsSuccessStatusCode) return new(SyncOutcome.Sent, 0, "");
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                return new(SyncOutcome.KeyRejected, 0, "Your Herald key wasn't accepted. Check Settings");
            }
            var detail = await response.Content.ReadAsStringAsync();
            Log.Write($"Relay answered {(int)response.StatusCode}: {detail}");
            return new(SyncOutcome.Failed, 0, $"The relay answered {(int)response.StatusCode}; will retry");
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            Log.Write("Relay unreachable: " + ex.Message);
            return new(SyncOutcome.Offline, 0, "Can't reach the relay; will retry");
        }
    }

    /// <summary>Asks the relay who this key belongs to. Returns the member name, or an error.</summary>
    public static async Task<(bool Ok, string Message)> TestAsync(string relayUrl, string memberKey)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, RelayEndpoint(relayUrl, "/v1/me"));
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", memberKey.Trim());
            using var response = await Http.SendAsync(request);
            if (response.StatusCode == HttpStatusCode.Unauthorized) return (false, "Key not accepted");
            if (!response.IsSuccessStatusCode) return (false, $"Relay answered {(int)response.StatusCode}");
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            return (true, "Connected as " + doc.RootElement.GetProperty("name").GetString());
        }
        catch (UriFormatException)
        {
            return (false, "That relay address doesn't look right");
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            return (false, "Can't reach the relay");
        }
    }

    private static Uri RelayEndpoint(string relayUrl, string path)
    {
        var baseUrl = relayUrl.Trim().TrimEnd('/');
        if (!baseUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) baseUrl = "https://" + baseUrl.Replace("http://", "");
        return new Uri(baseUrl + path);
    }

    private static Dictionary<string, HashSet<string>> LoadSent()
    {
        try
        {
            if (File.Exists(AppFolders.SentFile))
            {
                return JsonSerializer.Deserialize<Dictionary<string, HashSet<string>>>(File.ReadAllText(AppFolders.SentFile)) ?? new();
            }
        }
        catch (Exception ex)
        {
            Log.Write("Could not read sent list: " + ex.Message);
        }
        return new();
    }

    private void SaveSent()
    {
        var tmp = AppFolders.SentFile + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(_sent));
        File.Move(tmp, AppFolders.SentFile, overwrite: true);
    }
}
