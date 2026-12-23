using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Drawing;
using System.Security.Principal;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

static class Remove
{
    static readonly string TestRoot = Environment.GetEnvironmentVariable("RUNA_REMOVE_TEST_ROOT");
    static readonly bool Test = !string.IsNullOrEmpty(TestRoot);
    static readonly string AppData = Test ? Path.Combine(TestRoot, @"AppData\Roaming") : Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    static readonly string Local = Test ? Path.Combine(TestRoot, @"AppData\Local") : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Home = Test ? TestRoot : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    static readonly RegistryKey Cu = Test ? Registry.CurrentUser.CreateSubKey(@"Software\runa-remove-test") : Registry.CurrentUser;
    static readonly List<string> Done = new List<string>(), Skipped = new List<string>();

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Contains("/y")) { try { Console.OutputEncoding = Encoding.UTF8; } catch { } Run(); foreach (var x in Report()) Console.WriteLine(x); return Skipped.Count == 0 ? 0 : 2; }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Ui());
        return 0;
    }

    public static bool Admin()
    {
        try { return new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator); } catch { return false; }
    }

    public static void Run()
    {
        var dirs = InstallDirs();
        StopProcesses(dirs);
        foreach (var d in dirs) RunUninstaller(d);
        foreach (var d in dirs) Wipe(d);
        Wipe(Path.Combine(AppData, "runa"));
        Wipe(Path.Combine(Local, "runa-updater"));
        Wipe(Path.Combine(Local, "runa-desktop-updater"));
        WipeFiles(Path.Combine(Home, "Desktop"), "runa.lnk");
        WipeFiles(Path.Combine(AppData, @"Microsoft\Windows\Start Menu\Programs"), "runa.lnk");
        WipeFiles(Path.Combine(AppData, @"Microsoft\Windows\Recent"), "runa-setup*", "runa-remove*", "runa.lnk");
        WipeFiles(Path.Combine(Local, "CrashDumps"), "runa.exe*");
        WipeFiles(Downloads(), "runa-setup-*.exe", "runa-setup-*.exe.sig.json", "runa-setup-*.exe.blockmap");
        if (!Test && Admin()) WipeFiles(@"C:\Windows\Prefetch", "RUNA.EXE-*.pf", "RUNA-SETUP-*.pf", "RUNA-REMOVE.EXE-*.pf", "TOR.EXE-*.pf");
        CleanRegistry(dirs);
    }

    public static IEnumerable<string> Report() { return Done.Select(x => "удалено: " + x).Concat(Skipped.Select(x => "не вышло: " + x)); }
    public static int Misses() { return Skipped.Count; }

    static string Downloads()
    {
        using (var k = Cu.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"))
        {
            var v = k == null ? null : k.GetValue("{374DE290-123F-4565-9164-39C4925E467B}") as string;
            return Test || string.IsNullOrEmpty(v) ? Path.Combine(Home, "Downloads") : Environment.ExpandEnvironmentVariables(v);
        }
    }

    static bool IsRuna(string dir)
    {
        return !string.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, "runa.exe")) && File.Exists(Path.Combine(dir, @"resources\app.asar"));
    }

    static List<string> InstallDirs()
    {
        var found = new List<string>();
        var guess = Path.Combine(Local, @"Programs\runa");
        if (IsRuna(guess)) found.Add(guess);
        foreach (var hive in Test ? new[] { Cu } : new[] { Registry.CurrentUser, Registry.LocalMachine })
        using (var root = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall"))
        {
            if (root == null) continue;
            foreach (var name in root.GetSubKeyNames())
            using (var k = root.OpenSubKey(name))
            {
                if (k == null || (k.GetValue("DisplayName") as string ?? "").Split(' ')[0] != "runa") continue;
                var loc = (k.GetValue("InstallLocation") as string ?? "").Trim('"');
                if (string.IsNullOrEmpty(loc)) { var u = (k.GetValue("UninstallString") as string ?? "").Split('"').FirstOrDefault(s => s.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)); if (u != null) loc = Path.GetDirectoryName(u); }
                if (IsRuna(loc) && !found.Any(f => string.Equals(Path.GetFullPath(f), Path.GetFullPath(loc), StringComparison.OrdinalIgnoreCase))) found.Add(loc);
            }
        }
        return found;
    }

    static void StopProcesses(List<string> dirs)
    {
        var roots = dirs.Select(d => Path.GetFullPath(d).TrimEnd('\\') + "\\").ToList();
        roots.Add(Path.Combine(AppData, "runa") + "\\");
        foreach (var name in new[] { "runa", "tor", "lyrebird" })
        foreach (var p in Process.GetProcessesByName(name))
        {
            try
            {
                var path = p.MainModule.FileName;
                if (roots.Any(r => path.StartsWith(r, StringComparison.OrdinalIgnoreCase))) { p.Kill(); p.WaitForExit(5000); Done.Add("процесс " + name + ".exe"); }
            }
            catch { }
        }
    }

    static void RunUninstaller(string dir)
    {
        var u = Path.Combine(dir, "Uninstall runa.exe");
        if (!File.Exists(u)) return;
        try { using (var p = Process.Start(new ProcessStartInfo(u, "/S") { UseShellExecute = false })) p.WaitForExit(60000); System.Threading.Thread.Sleep(2500); }
        catch { }
    }

    static void Wipe(string dir)
    {
        if (!Directory.Exists(dir)) return;
        for (int i = 0; i < 5; i++)
        {
            try
            {
                foreach (var f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) File.SetAttributes(f, FileAttributes.Normal);
                Directory.Delete(dir, true); Done.Add(dir); return;
            }
            catch { System.Threading.Thread.Sleep(800); }
        }
        Skipped.Add(dir);
    }

    static void WipeFiles(string dir, params string[] masks)
    {
        if (!Directory.Exists(dir)) return;
        foreach (var m in masks)
        {
            string[] files;
            try { files = Directory.GetFiles(dir, m); } catch { Skipped.Add(Path.Combine(dir, m)); continue; }
            foreach (var f in files) { try { File.SetAttributes(f, FileAttributes.Normal); File.Delete(f); Done.Add(f); } catch { Skipped.Add(f); } }
        }
    }

    static string Rot13(string s)
    {
        return new string(s.Select(c => c >= 'a' && c <= 'z' ? (char)('a' + (c - 'a' + 13) % 26) : c >= 'A' && c <= 'Z' ? (char)('A' + (c - 'A' + 13) % 26) : c).ToArray());
    }

    static void CleanRegistry(List<string> dirs)
    {
        var marks = dirs.Select(d => Path.GetFullPath(d).TrimEnd('\\').ToLowerInvariant()).ToList();
        marks.Add(Path.Combine(Local, @"Programs\runa").ToLowerInvariant());
        Func<string, bool> ours = v => { var l = v.ToLowerInvariant(); return marks.Any(m => l.Contains(m)) || l.Contains("runa-setup-") || l.Contains("runa-remove") || l.EndsWith("\\runa.lnk"); };
        DropValues(@"Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache", ours);
        DropValues(@"Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Compatibility Assistant\Store", ours);
        DropValues(@"Software\Microsoft\Windows\CurrentVersion\Explorer\FeatureUsage\AppSwitched", ours);
        DropValues(@"Software\Microsoft\Windows\CurrentVersion\Explorer\FeatureUsage\ShowJumpView", ours);
        using (var ua = Cu.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist"))
            if (ua != null) foreach (var g in ua.GetSubKeyNames()) DropValues(@"Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist\" + g + @"\Count", v => ours(Rot13(v)) || Rot13(v).ToLowerInvariant().EndsWith("\\runa.exe"));
        foreach (var hive in new[] { Cu })
        using (var root = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall", true))
            if (root != null) foreach (var name in root.GetSubKeyNames())
            {
                bool drop;
                using (var k = root.OpenSubKey(name)) drop = k != null && (k.GetValue("DisplayName") as string ?? "").Split(' ')[0] == "runa" && (k.GetValue("Publisher") as string ?? "runa").Length >= 0 && ours((k.GetValue("UninstallString") as string ?? "") + (k.GetValue("InstallLocation") as string ?? ""));
                if (drop) { try { root.DeleteSubKeyTree(name); Done.Add(@"реестр: Uninstall\" + name); } catch { Skipped.Add(@"реестр: Uninstall\" + name); } }
            }
        using (var sw = Cu.OpenSubKey("Software", true))
            if (sw != null) foreach (var name in sw.GetSubKeyNames())
            {
                bool drop;
                using (var k = sw.OpenSubKey(name)) drop = k != null && ours(k.GetValue("InstallLocation") as string ?? "");
                if (drop) { try { sw.DeleteSubKeyTree(name); Done.Add(@"реестр: Software\" + name); } catch { Skipped.Add(@"реестр: Software\" + name); } }
            }
    }

    static void DropValues(string path, Func<string, bool> match)
    {
        try
        {
            using (var k = Cu.OpenSubKey(path, true))
            {
                if (k == null) return;
                foreach (var v in k.GetValueNames().Where(match).ToList()) { k.DeleteValue(v, false); var ua = path.Contains("UserAssist"); var n = ua ? Rot13(v) : v; Done.Add("запись windows: " + (ua ? "журнал запусков" : path.Split('\\').Last()) + " — " + (n.Length > 60 ? "…" + n.Substring(n.Length - 60) : n)); }
            }
        }
        catch { Skipped.Add("реестр: " + path); }
    }

    public static void SelfDelete()
    {
        if (Test) return;
        try
        {
            var me = Process.GetCurrentProcess().MainModule.FileName;
            Process.Start(new ProcessStartInfo("cmd.exe", "/c ping -n 3 127.0.0.1 >nul & del /f /q \"" + me + "\"") { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden });
        }
        catch { }
    }
}

sealed class Ui : Form
{
    static readonly Color Bg = Color.FromArgb(11, 11, 10), Card = Color.FromArgb(24, 24, 22), Ink = Color.FromArgb(236, 231, 218), Dim = Color.FromArgb(160, 156, 146), Bad = Color.FromArgb(240, 128, 116), Ok = Color.FromArgb(150, 214, 150);
    readonly Label title = Lbl(16f, true), text = Lbl(10f, false), admin = Lbl(10f, false);
    readonly Button go = new Button(), cancel = new Button(), elevate = new Button();
    readonly TextBox log = new TextBox();
    readonly TableLayoutPanel grid = new TableLayoutPanel(), acts = new TableLayoutPanel();
    bool ran;

    static Label Lbl(float size, bool bold)
    {
        return new Label { AutoSize = true, MaximumSize = new Size(456, 0), Font = new Font(bold ? "Segoe UI Semibold" : "Segoe UI", size), Margin = new Padding(0, 0, 0, 10), Anchor = AnchorStyles.Left | AnchorStyles.Right };
    }

    public Ui()
    {
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96f, 96f); AutoScaleMode = AutoScaleMode.Dpi;
        Text = "runa — удаление";
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        BackColor = Bg; ForeColor = Ink; Font = new Font("Segoe UI", 10f);
        FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        AutoSize = true; AutoSizeMode = AutoSizeMode.GrowAndShrink; Padding = new Padding(32, 18, 32, 24);

        var pic = new PictureBox { Size = new Size(140, 140), SizeMode = PictureBoxSizeMode.Zoom, BackColor = Bg, Anchor = AnchorStyles.None, Margin = new Padding(0, 0, 0, 8) };
        try { using (var st = typeof(Ui).Assembly.GetManifestResourceStream("mz.png")) if (st != null) pic.Image = Image.FromStream(st); } catch { }

        title.Text = "удаление руны без следов"; title.Anchor = AnchorStyles.None;
        text.Text = "сотрётся: программа, профиль (ключи, переписки, файлы), кэш tor, ярлыки, записи windows о запусках руны и установщики runa-setup в папке «загрузки».\n\nруна в браузере не затрагивается: её стирает кнопка «стереть всё» внутри.";
        text.ForeColor = Dim;
        Style(elevate, false); elevate.Text = "перезапустить от имени администратора"; elevate.Height = 40; elevate.Dock = DockStyle.Fill; elevate.Margin = new Padding(0, 0, 0, 14); elevate.Click += (s, e) => Elevate();
        log.Multiline = true; log.ReadOnly = true; log.ScrollBars = ScrollBars.Vertical; log.BorderStyle = BorderStyle.None; log.BackColor = Card; log.ForeColor = Dim;
        log.Font = new Font("Consolas", 8.5f); log.Size = new Size(456, 240); log.Margin = new Padding(0, 0, 0, 14); log.Visible = false;
        Style(go, true); go.Text = "удалить"; go.Height = 44; go.Dock = DockStyle.Fill; go.Margin = new Padding(0, 0, 8, 0); go.Click += async (s, e) => await Wipe();
        Style(cancel, false); cancel.Text = "отмена"; cancel.Height = 44; cancel.Dock = DockStyle.Fill; cancel.Margin = new Padding(0); cancel.Click += (s, e) => Close();

        acts.ColumnCount = 2; acts.RowCount = 1; acts.AutoSize = true; acts.Dock = DockStyle.Fill; acts.Margin = new Padding(0, 4, 0, 0);
        acts.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 66f)); acts.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 34f));
        acts.RowStyles.Add(new RowStyle(SizeType.Absolute, 44f));
        acts.Controls.Add(go, 0, 0); acts.Controls.Add(cancel, 1, 0);

        grid.ColumnCount = 1; grid.AutoSize = true; grid.AutoSizeMode = AutoSizeMode.GrowAndShrink; grid.Dock = DockStyle.Fill; grid.BackColor = Bg;
        grid.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 456f));
        foreach (var c in new Control[] { pic, title, text, admin, elevate, log, acts }) { grid.RowStyles.Add(new RowStyle(SizeType.AutoSize)); grid.Controls.Add(c); }
        Controls.Add(grid);
        ShowAdmin();
        FormClosed += (s, e) => { if (ran) Remove.SelfDelete(); };
        ResumeLayout(true);
    }

    void ShowAdmin()
    {
        var a = Remove.Admin();
        admin.Text = a ? "права администратора есть: сотрётся всё, включая журнал запусков windows (prefetch)." : "открыто без прав администратора: журнал запусков windows (prefetch) не сотрётся. лучше перезапустить от имени администратора.";
        admin.ForeColor = a ? Ok : Bad; elevate.Visible = !a;
    }

    static void Style(Button b, bool primary)
    {
        b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderSize = 0; b.Cursor = Cursors.Hand; b.Font = new Font("Segoe UI Semibold", 10.5f);
        b.BackColor = primary ? Ink : Card; b.ForeColor = primary ? Bg : Ink;
        b.FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(255, 250, 238) : Color.FromArgb(36, 36, 33);
    }

    void Elevate()
    {
        try { Process.Start(new ProcessStartInfo(Application.ExecutablePath) { UseShellExecute = true, Verb = "runas" }); Close(); }
        catch { admin.Text = "windows не дал права администратора. можно удалить и так — без журнала prefetch."; }
    }

    async Task Wipe()
    {
        if (ran) { Close(); return; }
        if (MessageBox.Show(this, "стереть руну с этого компьютера? вернуть ключи и переписки будет нельзя.", "runa", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        go.Enabled = cancel.Enabled = elevate.Enabled = false; go.Text = "стираю…";
        await Task.Run(() => Remove.Run());
        ran = true;
        SuspendLayout();
        text.Visible = admin.Visible = elevate.Visible = false; log.Visible = true;
        log.Lines = Remove.Report().ToArray();
        var miss = Remove.Misses();
        title.Text = miss == 0 ? "готово: следов руны не осталось" : "готово, кроме строк «не вышло»";
        title.ForeColor = miss == 0 ? Ok : Bad;
        go.Enabled = true; go.Text = "закрыть"; cancel.Visible = false; acts.SetColumnSpan(go, 2); go.Margin = new Padding(0);
        ResumeLayout(true);
    }
}
