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
#if TEST
    static readonly string TestRoot = Environment.GetEnvironmentVariable("RUNA_REMOVE_TEST_ROOT");
#else
    static readonly string TestRoot = null;
#endif
    static readonly bool Test = !string.IsNullOrEmpty(TestRoot);
    static readonly string AppData = Test ? Path.Combine(TestRoot, @"AppData\Roaming") : Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    static readonly string Local = Test ? Path.Combine(TestRoot, @"AppData\Local") : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Home = Test ? TestRoot : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    static readonly RegistryKey Cu = Test ? Registry.CurrentUser.CreateSubKey(@"Software\runa-remove-test") : Registry.CurrentUser;
    static readonly List<string> Done = new List<string>(), Skipped = new List<string>();
    static readonly string[] Ids = { "net.lowvisibility.runa", "electron.app.runa" };
    static readonly string[] Pf = { "RUNA.EXE-*.pf", "RUNA-SETUP-*.pf", "RUNA-REMOVE*.pf", "UNINSTALL RUNA.EXE-*.pf", "TOR.EXE-*.pf", "LYREBIRD.EXE-*.pf" };
    public static bool Found;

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
        var common = new List<string>();
        var dirs = InstallDirs(common);
        Found = dirs.Count > 0 || Directory.Exists(Path.Combine(AppData, "runa"));
        StopProcesses(dirs);
        foreach (var d in dirs) RunUninstaller(d, common.Contains(d));
        foreach (var d in dirs) Wipe(d);
        Wipe(Path.Combine(AppData, "runa"));
        Wipe(Path.Combine(Local, "runa-updater"));
        Wipe(Path.Combine(Local, "runa-desktop-updater"));
        WipeFiles(Path.Combine(Home, "Desktop"), "runa.lnk");
        WipeFiles(Path.Combine(AppData, @"Microsoft\Windows\Start Menu\Programs"), "runa.lnk");
        WipeFiles(Path.Combine(AppData, @"Microsoft\Windows\Recent"), "runa-setup*", "runa-remove*", "runa.lnk");
        WipeFiles(Path.Combine(Local, "CrashDumps"), "runa.exe*");
        WipeFiles(Downloads(), "runa-setup-*.exe", "runa-setup-*.exe.sig.json", "runa-setup-*.exe.blockmap");
        CleanRegistry(dirs);
        if (!Test && Found) Prefetch();
    }

    // Права администратора нужны только здесь, и получает их не удалялка, а cmd.exe самой windows с готовой строкой:
    // удалялка лежит в «загрузках», и рядом с ней мог оказаться чужой файл
    static void Prefetch()
    {
        var win = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        var line = "/d /c del /f /q " + string.Join(" ", Pf.Select(m => "\"" + Path.Combine(win, "Prefetch", m) + "\""))
            + string.Concat(Pf.Select(m => " & (if exist \"" + Path.Combine(win, "Prefetch", m) + "\" exit 1)"));   // del молчит и о занятом файле
        try
        {
            using (var p = Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), line) { UseShellExecute = true, Verb = Admin() ? "" : "runas", WindowStyle = ProcessWindowStyle.Hidden, WorkingDirectory = Environment.SystemDirectory }))
            {
                if (p.WaitForExit(30000) && p.ExitCode == 0) Done.Add("журнал запусков windows (prefetch)");
                else Skipped.Add("журнал запусков windows (prefetch)");
            }
        }
        catch { Skipped.Add("журнал запусков windows (prefetch): нет разрешения администратора"); }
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

    // common — установлено «для всех»: запись об этом лежит там, куда пишет только администратор
    static List<string> InstallDirs(List<string> common)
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
                if (IsRuna(loc) && !found.Any(f => string.Equals(Path.GetFullPath(f), Path.GetFullPath(loc), StringComparison.OrdinalIgnoreCase))) { found.Add(loc); if (hive == Registry.LocalMachine) common.Add(loc); }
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

    static void RunUninstaller(string dir, bool common)
    {
        var u = Path.Combine(dir, "Uninstall runa.exe");
        if (!File.Exists(u)) return;
        try { using (var p = Process.Start(new ProcessStartInfo(u, "/S") { UseShellExecute = common, Verb = common ? "runas" : "" })) p.WaitForExit(60000); System.Threading.Thread.Sleep(2500); }
        catch { }
    }

    static void Wipe(string dir)
    {
        if (!Directory.Exists(dir)) return;
        if (IsLink(dir)) { Skipped.Add(dir + " — это ссылка на другую папку, сотри её содержимое сам"); return; }
        for (int i = 0; i < 5; i++)
        {
            try
            {
                Drop(dir); Done.Add(dir); return;
            }
            catch { System.Threading.Thread.Sleep(800); }
        }
        Skipped.Add(dir);
    }

    static bool IsLink(string path) { return (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0; }

    // по ссылкам внутрь чужих папок не ходим: стираем саму ссылку
    static void Drop(string dir)
    {
        foreach (var f in Directory.GetFiles(dir)) { if (!IsLink(f)) File.SetAttributes(f, FileAttributes.Normal); File.Delete(f); }
        foreach (var d in Directory.GetDirectories(dir)) { if (IsLink(d)) Directory.Delete(d, false); else Drop(d); }
        Directory.Delete(dir, false);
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
        Func<string, bool> ours = v => { var l = v.ToLowerInvariant(); return marks.Any(m => l.Contains(m)) || l.Contains("runa-setup-") || l.Contains("runa-remove") || l.EndsWith("\\runa.lnk") || Ids.Any(l.Contains); };
        DropValues(@"Software\Microsoft\Windows\CurrentVersion\Run", ours, true);
        DropValues(@"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run", ours);
        DropValues(@"Software\Microsoft\Windows\CurrentVersion\Explorer\FeatureUsage\AppBadgeUpdated", ours);
        DropValues(@"Software\Microsoft\Windows\CurrentVersion\Explorer\FeatureUsage\AppLaunch", ours);
        foreach (var id in Ids) { DropKey(@"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\" + id); DropKey(@"Software\Classes\AppUserModelId\" + id); }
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

    static void DropKey(string path)
    {
        try
        {
            using (var k = Cu.OpenSubKey(path)) if (k == null) return;
            Cu.DeleteSubKeyTree(path); Done.Add("реестр: " + path);
        }
        catch { Skipped.Add("реестр: " + path); }
    }

    static void DropValues(string path, Func<string, bool> match, bool data = false)
    {
        try
        {
            using (var k = Cu.OpenSubKey(path, true))
            {
                if (k == null) return;
                foreach (var v in k.GetValueNames().Where(v => match(v) || (data && match(k.GetValue(v) as string ?? ""))).ToList()) { k.DeleteValue(v, false); var ua = path.Contains("UserAssist"); var n = ua ? Rot13(v) : v; Done.Add("запись windows: " + (ua ? "журнал запусков" : path.Split('\\').Last()) + " — " + (n.Length > 60 ? "…" + n.Substring(n.Length - 60) : n)); }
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
    readonly Label title = Lbl(16f, true), text = Lbl(10f, false), note = Lbl(10f, false);
    readonly Button go = new Button(), cancel = new Button();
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

        title.Text = "удаление руны"; title.Anchor = AnchorStyles.None;
        text.Text = "сотрётся: программа, профиль (ключи, переписки, файлы), кэш tor, ярлыки, записи windows о запусках руны и установщики runa-setup в папке «загрузки».\n\nруна в браузере не затрагивается: её стирает кнопка «стереть всё» внутри.";
        text.ForeColor = Dim;
        note.Text = "в конце windows спросит разрешение администратора: оно нужно только чтобы стереть журнал запусков (prefetch)."; note.ForeColor = Dim;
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
        foreach (var c in new Control[] { pic, title, text, note, log, acts }) { grid.RowStyles.Add(new RowStyle(SizeType.AutoSize)); grid.Controls.Add(c); }
        Controls.Add(grid);
        FormClosed += (s, e) => { if (ran) Remove.SelfDelete(); };
        ResumeLayout(true);
    }

    static void Style(Button b, bool primary)
    {
        b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderSize = 0; b.Cursor = Cursors.Hand; b.Font = new Font("Segoe UI Semibold", 10.5f);
        b.BackColor = primary ? Ink : Card; b.ForeColor = primary ? Bg : Ink;
        b.FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(255, 250, 238) : Color.FromArgb(36, 36, 33);
    }

    async Task Wipe()
    {
        if (ran) { Close(); return; }
        if (MessageBox.Show(this, "стереть руну с этого компьютера? вернуть ключи и переписки будет нельзя.", "runa", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        go.Enabled = cancel.Enabled = false; go.Text = "стираю…";
        await Task.Run(() => Remove.Run());
        ran = true;
        SuspendLayout();
        text.Visible = false; log.Visible = true;
        log.Lines = Remove.Report().ToArray();
        var miss = Remove.Misses();
        title.Text = !Remove.Found ? "руны в этой учётной записи нет" : miss == 0 ? "готово: руна стёрта" : "готово, кроме строк «не вышло»";
        title.ForeColor = Remove.Found && miss == 0 ? Ok : Bad;
        note.Text = !Remove.Found ? "программы и профиля руны у пользователя «" + Environment.UserName + "» не нашлось. если руной пользовались под другой учётной записью windows, войди в неё и открой удалялку там, без «запуска от имени администратора»."
            : "стёрты программа, ключи, переписки и записи, про которые мы знаем. служебные журналы самой windows (bam, shimcache, уведомления) удалялка не трогает: по ним видно, что программа запускалась, но не переписку.";
        go.Enabled = true; go.Text = "закрыть"; cancel.Visible = false; acts.SetColumnSpan(go, 2); go.Margin = new Padding(0);
        ResumeLayout(true);
    }
}
