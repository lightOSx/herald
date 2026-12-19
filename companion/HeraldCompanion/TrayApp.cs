using System.Diagnostics;
using System.Drawing.Drawing2D;
using Microsoft.Win32;

namespace HeraldCompanion;

/// <summary>Lives in the notification area: watches Herald.lua and sends new entries.</summary>
public sealed class TrayApp : ApplicationContext
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValue = "HeraldCompanion";
    private static readonly TimeSpan Debounce = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan RetryEvery = TimeSpan.FromMinutes(10);

    private readonly NotifyIcon _icon;
    private readonly ToolStripMenuItem _status;
    private readonly ToolStripMenuItem _startWithWindows;
    private readonly Sender _sender = new();
    private readonly List<FileSystemWatcher> _watchers = new();
    private readonly System.Windows.Forms.Timer _retry;
    private readonly SynchronizationContext _ui;
    private System.Threading.Timer? _debounce;
    private Settings _settings = Settings.Load();
    private bool _warnedAboutKey;

    public TrayApp(bool startedByWindows)
    {
        _ui = SynchronizationContext.Current ?? new WindowsFormsSynchronizationContext();

        _status = new ToolStripMenuItem("Starting...") { Enabled = false };
        _startWithWindows = new ToolStripMenuItem("Start with Windows", null, (_, _) => ToggleStartWithWindows())
        {
            Checked = IsStartWithWindows(),
        };

        var menu = new ContextMenuStrip();
        menu.Items.Add(new ToolStripMenuItem("Herald companion") { Enabled = false, Font = new Font(menu.Font, FontStyle.Bold) });
        menu.Items.Add(_status);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Send now", null, (_, _) => _ = SyncNow());
        menu.Items.Add("Settings...", null, (_, _) => ShowSettings());
        menu.Items.Add(_startWithWindows);
        menu.Items.Add("Open log", null, (_, _) => OpenLog());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quit", null, (_, _) => Quit());

        _icon = new NotifyIcon
        {
            Icon = MakeIcon(),
            Text = "Herald companion",
            ContextMenuStrip = menu,
            Visible = true,
        };
        _icon.DoubleClick += (_, _) => ShowSettings();

        _retry = new System.Windows.Forms.Timer { Interval = (int)RetryEvery.TotalMilliseconds };
        _retry.Tick += (_, _) => _ = SyncNow();
        _retry.Start();

        Log.Write("Started");
        if (!_settings.IsComplete && !startedByWindows)
        {
            ShowSettings();
        }
        else
        {
            StartWatching();
            _ = SyncNow();
        }
    }

    private void StartWatching()
    {
        foreach (var w in _watchers) w.Dispose();
        _watchers.Clear();
        if (string.IsNullOrWhiteSpace(_settings.WowFolder)) return;

        foreach (var folder in HeraldFiles.SavedVariablesFolders(_settings.WowFolder))
        {
            var watcher = new FileSystemWatcher(folder, HeraldFiles.FileName)
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.Size,
                EnableRaisingEvents = true,
            };
            watcher.Changed += (_, _) => Soon();
            watcher.Created += (_, _) => Soon();
            watcher.Renamed += (_, _) => Soon();
            _watchers.Add(watcher);
        }
        Log.Write($"Watching {_watchers.Count} account folder(s) in {_settings.WowFolder}");
    }

    // The game writes the file in several steps; wait until it settles.
    private void Soon()
    {
        _debounce?.Dispose();
        _debounce = new System.Threading.Timer(_ => _ui.Post(_ => _ = SyncNow(), null), null, Debounce, Timeout.InfiniteTimeSpan);
    }

    private async Task SyncNow()
    {
        // A new account folder appears the first time someone plays on it.
        if (_settings.IsComplete && HeraldFiles.SavedVariablesFolders(_settings.WowFolder).Count() != _watchers.Count)
        {
            StartWatching();
        }

        var result = await _sender.SyncAsync(_settings);
        SetStatus(result.Message);

        if (result.Outcome == SyncOutcome.KeyRejected && !_warnedAboutKey)
        {
            _warnedAboutKey = true;
            _icon.ShowBalloonTip(8000, "Herald companion", result.Message, ToolTipIcon.Warning);
        }
        if (result.Outcome == SyncOutcome.Sent) _warnedAboutKey = false;
    }

    private void SetStatus(string text)
    {
        if (string.IsNullOrEmpty(text)) return;
        _status.Text = text;
        var tip = "Herald: " + text;
        _icon.Text = tip.Length > 127 ? tip[..127] : tip;
    }

    private SettingsForm? _settingsForm;

    private void ShowSettings()
    {
        if (_settingsForm is { IsDisposed: false })
        {
            _settingsForm.Activate();
            return;
        }
        _settingsForm = new SettingsForm(_settings);
        _settingsForm.FormClosed += (_, _) =>
        {
            if (_settingsForm.DialogResult == DialogResult.OK)
            {
                _settings = Settings.Load();
                StartWatching();
                _ = SyncNow();
            }
            else if (!_settings.IsComplete)
            {
                SetStatus("Open Settings to finish setup");
            }
        };
        _settingsForm.Show();
        _settingsForm.Activate();
    }

    private static bool IsStartWithWindows()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey);
        return key?.GetValue(RunValue) is string;
    }

    private void ToggleStartWithWindows()
    {
        using var key = Registry.CurrentUser.CreateSubKey(RunKey);
        if (IsStartWithWindows())
        {
            key.DeleteValue(RunValue, false);
        }
        else
        {
            key.SetValue(RunValue, $"\"{Environment.ProcessPath}\" --background");
        }
        _startWithWindows.Checked = IsStartWithWindows();
    }

    private static void OpenLog()
    {
        if (!File.Exists(AppFolders.LogFile)) Log.Write("Log opened");
        Process.Start(new ProcessStartInfo(AppFolders.LogFile) { UseShellExecute = true });
    }

    private void Quit()
    {
        Log.Write("Quit");
        _icon.Visible = false;
        foreach (var w in _watchers) w.Dispose();
        _retry.Dispose();
        _debounce?.Dispose();
        ExitThread();
    }

    // A small gold disc with a bright center: drawn here so there are no image files to ship.
    private static Icon MakeIcon()
    {
        using var bmp = new Bitmap(32, 32);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            using var rim = new SolidBrush(Color.FromArgb(255, 120, 80, 20));
            using var gold = new LinearGradientBrush(new Rectangle(3, 3, 26, 26),
                Color.FromArgb(255, 255, 226, 120), Color.FromArgb(255, 200, 140, 30), 90f);
            using var core = new SolidBrush(Color.FromArgb(255, 255, 250, 225));
            g.FillEllipse(rim, 1, 1, 30, 30);
            g.FillEllipse(gold, 3, 3, 26, 26);
            g.FillEllipse(core, 11, 11, 10, 10);
        }
        var handle = bmp.GetHicon();
        return Icon.FromHandle(handle);
    }
}
