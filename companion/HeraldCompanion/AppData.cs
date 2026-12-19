using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace HeraldCompanion;

/// <summary>Where the companion keeps its own files: %AppData%\HeraldCompanion.</summary>
public static class AppFolders
{
    public static string Root
    {
        get
        {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "HeraldCompanion");
            Directory.CreateDirectory(dir);
            return dir;
        }
    }

    public static string SettingsFile => Path.Combine(Root, "settings.json");
    public static string SentFile => Path.Combine(Root, "sent.json");
    public static string LogFile => Path.Combine(Root, "log.txt");
}

public static class Log
{
    private static readonly object Gate = new();

    public static void Write(string message)
    {
        lock (Gate)
        {
            try
            {
                var file = AppFolders.LogFile;
                if (File.Exists(file) && new FileInfo(file).Length > 1_000_000)
                {
                    File.Move(file, file + ".old", overwrite: true);
                }
                File.AppendAllText(file, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {message}{Environment.NewLine}");
            }
            catch
            {
                // Logging must never take the app down.
            }
        }
    }
}

public sealed class Settings
{
    public string WowFolder { get; set; } = "";
    /// <summary>Defaults to the community relay, so members only need to paste their key.</summary>
    public string RelayUrl { get; set; } = DefaultRelayUrl;

    public const string DefaultRelayUrl = "https://herald-relay.lightosx.workers.dev";

    /// <summary>The member key, encrypted for this Windows user only.</summary>
    public string MemberKeyProtected { get; set; } = "";

    public bool IsComplete =>
        !string.IsNullOrWhiteSpace(WowFolder) && !string.IsNullOrWhiteSpace(RelayUrl) && !string.IsNullOrEmpty(MemberKey);

    [System.Text.Json.Serialization.JsonIgnore]
    public string MemberKey
    {
        get
        {
            if (string.IsNullOrEmpty(MemberKeyProtected)) return "";
            try
            {
                var bytes = ProtectedData.Unprotect(Convert.FromBase64String(MemberKeyProtected), null, DataProtectionScope.CurrentUser);
                return Encoding.UTF8.GetString(bytes);
            }
            catch
            {
                return "";
            }
        }
        set
        {
            MemberKeyProtected = string.IsNullOrEmpty(value)
                ? ""
                : Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(value.Trim()), null, DataProtectionScope.CurrentUser));
        }
    }

    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };

    public static Settings Load()
    {
        try
        {
            if (File.Exists(AppFolders.SettingsFile))
            {
                return JsonSerializer.Deserialize<Settings>(File.ReadAllText(AppFolders.SettingsFile)) ?? new Settings();
            }
        }
        catch (Exception ex)
        {
            Log.Write("Could not read settings: " + ex.Message);
        }
        return new Settings();
    }

    public void Save() => File.WriteAllText(AppFolders.SettingsFile, JsonSerializer.Serialize(this, Json));
}
