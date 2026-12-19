namespace HeraldCompanion;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        // Only one copy at a time.
        using var mutex = new Mutex(true, @"Local\HeraldCompanion", out var isFirst);
        if (!isFirst) return;

        ApplicationConfiguration.Initialize();
        Application.Run(new TrayApp(startedByWindows: args.Contains("--background")));
    }
}
