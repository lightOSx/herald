namespace HeraldCompanion;

/// <summary>Three things to set: the game folder, the relay address and the member's key.</summary>
public sealed class SettingsForm : Form
{
    private readonly TextBox _wow = new() { Width = 360 };
    private readonly TextBox _relay = new() { Width = 360 };
    private readonly TextBox _key = new() { Width = 360, UseSystemPasswordChar = true };
    private readonly Label _result = new() { AutoSize = true, MaximumSize = new Size(440, 0) };
    private readonly Button _test = new() { Text = "Test connection", AutoSize = true };

    public SettingsForm(Settings settings)
    {
        Text = "Herald companion: settings";
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        Padding = new Padding(14);
        Font = new Font("Segoe UI", 9.5f);

        _wow.Text = string.IsNullOrWhiteSpace(settings.WowFolder) ? HeraldFiles.DetectWowFolder() ?? "" : settings.WowFolder;
        _relay.Text = settings.RelayUrl;
        _key.Text = settings.MemberKey;

        var browse = new Button { Text = "Browse...", AutoSize = true };
        browse.Click += (_, _) =>
        {
            using var dialog = new FolderBrowserDialog
            {
                Description = "Choose your World of Warcraft folder",
                UseDescriptionForTitle = true,
                InitialDirectory = Directory.Exists(_wow.Text) ? _wow.Text : "",
            };
            if (dialog.ShowDialog(this) == DialogResult.OK) _wow.Text = dialog.SelectedPath;
        };

        var showKey = new CheckBox { Text = "Show", AutoSize = true };
        showKey.CheckedChanged += (_, _) => _key.UseSystemPasswordChar = !showKey.Checked;

        _test.Click += async (_, _) =>
        {
            _test.Enabled = false;
            _result.ForeColor = SystemColors.ControlText;
            _result.Text = "Testing...";
            var (ok, message) = await Sender.TestAsync(_relay.Text, _key.Text);
            _result.ForeColor = ok ? Color.DarkGreen : Color.Firebrick;
            _result.Text = message;
            _test.Enabled = true;
        };

        var save = new Button { Text = "Save", AutoSize = true, DialogResult = DialogResult.OK };
        var cancel = new Button { Text = "Cancel", AutoSize = true, DialogResult = DialogResult.Cancel };
        save.Click += (_, e) => Save();
        AcceptButton = save;
        CancelButton = cancel;

        var intro = new Label
        {
            AutoSize = true,
            MaximumSize = new Size(460, 0),
            Text = "Herald companion sends the milestones Herald records to your community's Discord. "
                 + "It only sends what Herald saved for you, and only after you log out or type /reload in game.",
            Margin = new Padding(0, 0, 0, 10),
        };

        var grid = new TableLayoutPanel { ColumnCount = 3, AutoSize = true };
        grid.Controls.Add(new Label { Text = "World of Warcraft folder", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 0);
        grid.Controls.Add(_wow, 1, 0);
        grid.Controls.Add(browse, 2, 0);
        grid.Controls.Add(new Label { Text = "Relay address", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 1);
        grid.Controls.Add(_relay, 1, 1);
        grid.Controls.Add(new Label { Text = "Your Herald key", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 2);
        grid.Controls.Add(_key, 1, 2);
        grid.Controls.Add(showKey, 2, 2);

        var testRow = new FlowLayoutPanel { AutoSize = true, Margin = new Padding(0, 8, 0, 0) };
        testRow.Controls.Add(_test);
        _result.Margin = new Padding(8, 7, 0, 0);
        testRow.Controls.Add(_result);

        var buttons = new FlowLayoutPanel
        {
            FlowDirection = FlowDirection.RightToLeft,
            AutoSize = true,
            Dock = DockStyle.Fill,
            Margin = new Padding(0, 12, 0, 0),
        };
        buttons.Controls.Add(cancel);
        buttons.Controls.Add(save);

        var layout = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false };
        layout.Controls.Add(intro);
        layout.Controls.Add(grid);
        layout.Controls.Add(testRow);
        layout.Controls.Add(buttons);
        Controls.Add(layout);
    }

    private void Save()
    {
        var folder = HeraldFiles.NormalizeWowFolder(_wow.Text.Trim());
        if (folder == null)
        {
            MessageBox.Show(this,
                "That doesn't look like a World of Warcraft folder. Choose the folder that contains _forever_ (or WTF).",
                "Herald companion", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            DialogResult = DialogResult.None;
            return;
        }

        var settings = Settings.Load();
        settings.WowFolder = folder;
        settings.RelayUrl = _relay.Text.Trim();
        settings.MemberKey = _key.Text.Trim();
        settings.Save();
        Log.Write("Settings saved");
    }
}
