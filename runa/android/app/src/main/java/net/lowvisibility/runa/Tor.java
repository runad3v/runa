package net.lowvisibility.runa;

import android.content.Context;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

final class Tor {
    interface Listener { void status(String mode, int pct, String text, boolean failed); }

    static final int LANES = 32;
    static final List<String> MODES = Arrays.asList("direct", "snowflake", "obfs4", "meek");
    private static final Pattern PHASE = Pattern.compile("PROGRESS=(\\d+)[^\\r\\n]*SUMMARY=\"([^\"]*)\"");

    private final Context ctx;
    private final File data, res;
    volatile Runnable onLost = () -> { };
    private volatile Process proc;
    volatile int port;
    volatile int[] lanePorts = new int[0];
    volatile String mode = "";

    Tor(Context c) {
        ctx = c;
        data = new File(c.getFilesDir(), "tor");
        res = new File(c.getFilesDir(), "tor-res");
    }

    boolean ready() { return proc != null && port > 0 && lanePorts.length == LANES; }

    static List<String> order(String last, boolean hasFresh, boolean hasCustom) {
        if (hasCustom) return Arrays.asList("custom");
        List<String> all = new ArrayList<>();
        all.add("direct");
        if (hasFresh) all.add("fresh");
        all.addAll(MODES.subList(1, MODES.size()));
        if (last == null || !all.contains(last)) return all;
        List<String> out = new ArrayList<>();
        out.add(last);
        if (hasFresh && !last.equals("fresh")) out.add("fresh");
        for (String m : all) if (!m.equals(last) && !m.equals("fresh")) out.add(m);
        return out;
    }

    static List<String> parseBridges(String text) {
        List<String> out = new ArrayList<>();
        for (String s : String.valueOf(text == null ? "" : text).split("[\\r\\n]+")) {
            s = s.trim().replaceFirst("(?i)^bridge\\s+", "");
            if (s.matches("^[\\x20-\\x7e]+$") && s.matches("^(obfs4|webtunnel|snowflake|meek_lite) \\S.*")) out.add(s);
            if (out.size() >= 20) break;
        }
        return out;
    }

    String start(String last, List<String> fresh, List<String> custom, Listener l) throws IOException {
        IOException err = null;
        for (String m : order(last, !fresh.isEmpty(), !custom.isEmpty())) {
            try {
                startOne(m, m.equals("fresh") ? fresh : custom, l);
                return m;
            } catch (IOException e) {
                err = e;
                l.status(m, 0, "не вышло: " + e.getMessage(), true);
            }
        }
        throw err != null ? err : new IOException("tor не запустился");
    }

    // Пауза перед новой попыткой: телефон мог включиться без сети, человек не должен нажимать «подключиться» сам
    static long pause(boolean wasOnline, int fails) { return wasOnline ? 15_000 : Math.min(60_000L << Math.min(fails, 4), 600_000); }

    static boolean outside(InetAddress a) { return !a.isLoopbackAddress() && !a.isLinkLocalAddress(); }

    static boolean hasNetwork() {
        try {
            for (java.net.NetworkInterface n : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) {
                if (n.isUp()) for (InetAddress a : java.util.Collections.list(n.getInetAddresses())) if (outside(a)) return true;
            }
            return false;
        } catch (Exception e) { return true; }
    }

    private static int stallMs(String m) { return m.equals("direct") ? 20000 : 45000; }

    private void unpack() throws IOException {
        res.mkdirs();
        for (String f : new String[] { "geoip", "geoip6", "pt_config.json" }) {
            File dst = new File(res, f);
            try (InputStream in = ctx.getAssets().open("tor/" + f)) {
                byte[] b = in.readAllBytes();
                if (dst.length() == b.length) continue;
                try (FileOutputStream o = new FileOutputStream(dst)) { o.write(b); }
            }
        }
    }

    // Занимаем все порты сразу и отпускаем вместе: по одному система иногда выдаёт один и тот же дважды, и Tor не запускается.
    private static int[] freePorts(int n) throws IOException {
        ServerSocket[] open = new ServerSocket[n];
        int[] out = new int[n];
        try {
            for (int i = 0; i < n; i++) { open[i] = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")); out[i] = open[i].getLocalPort(); }
        } finally {
            for (ServerSocket s : open) if (s != null) try { s.close(); } catch (IOException ignored) { }
        }
        return out;
    }

    private List<String> builtIn(String m) throws IOException {
        JSONObject cfg;
        try { cfg = new JSONObject(new String(Files.readAllBytes(new File(res, "pt_config.json").toPath()), StandardCharsets.UTF_8)); }
        catch (Exception e) { throw new IOException("pt_config.json"); }
        List<String> out = new ArrayList<>();
        JSONArray a = cfg.optJSONObject("bridges") == null ? null : cfg.optJSONObject("bridges").optJSONArray(m);
        if (a != null) for (int i = 0; i < a.length(); i++) out.add(a.optString(i));
        return out;
    }

    private String torrc(String m, List<String> custom, int ctl, File cookie) throws IOException {
        String lib = ctx.getApplicationInfo().nativeLibraryDir;
        StringBuilder b = new StringBuilder();
        b.append("DataDirectory ").append(data.getAbsolutePath()).append('\n');
        b.append("SocksPort 127.0.0.1:").append(port).append(" IsolateDestAddr\n");
        for (int p : lanePorts) b.append("SocksPort 127.0.0.1:").append(p).append('\n');
        b.append("ControlPort 127.0.0.1:").append(ctl).append('\n');
        b.append("CookieAuthentication 1\nCookieAuthFile ").append(cookie.getAbsolutePath()).append('\n');
        b.append("ClientOnly 1\nAvoidDiskWrites 1\nSafeLogging 1\nLog notice stdout\n");
        b.append("__OwningControllerProcess ").append(android.os.Process.myPid()).append('\n');
        b.append("GeoIPFile ").append(new File(res, "geoip").getAbsolutePath()).append('\n');
        b.append("GeoIPv6File ").append(new File(res, "geoip6").getAbsolutePath()).append('\n');
        List<String> bridges = m.equals("custom") || m.equals("fresh") ? custom : m.equals("direct") ? new ArrayList<>() : builtIn(m);
        if (!bridges.isEmpty()) {
            String lyre = lib + "/liblyrebird.so";
            b.append("UseBridges 1\n");
            b.append("ClientTransportPlugin meek_lite,obfs4,webtunnel exec ").append(lyre).append('\n');
            b.append("ClientTransportPlugin snowflake exec ").append(lyre).append('\n');
            for (String x : bridges) b.append("Bridge ").append(x).append('\n');
        }
        return b.toString();
    }

    private synchronized void startOne(String m, List<String> custom, Listener l) throws IOException {
        stop();
        unpack();
        data.mkdirs();
        int[] free = freePorts(LANES + 2);
        port = free[0];
        lanePorts = Arrays.copyOfRange(free, 2, LANES + 2);
        int ctl = free[1];
        File cookie = new File(data, "control_auth_cookie"), rc = new File(data, "torrc");
        cookie.delete();
        try (FileOutputStream o = new FileOutputStream(rc)) { o.write(torrc(m, custom, ctl, cookie).getBytes(StandardCharsets.UTF_8)); }
        ProcessBuilder pb = new ProcessBuilder(ctx.getApplicationInfo().nativeLibraryDir + "/libtor.so", "-f", rc.getAbsolutePath());
        pb.redirectErrorStream(true);
        pb.directory(data);
        proc = pb.start();
        final Process p = proc;
        Thread drain = new Thread(() -> {
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) { while (r.readLine() != null) { } }
            catch (IOException ignored) { }
        }, "tor-out");
        drain.setDaemon(true);
        drain.start();
        mode = m;
        long last = System.currentTimeMillis();
        int pct = -1;
        Control c = null;
        try {
            while (true) {
                if (!p.isAlive()) throw new IOException("tor вышел (" + p.exitValue() + ")");
                if (System.currentTimeMillis() - last > stallMs(m)) throw new IOException("нет продвижения");
                try { Thread.sleep(1000); } catch (InterruptedException e) { throw new IOException("прервано"); }
                try {
                    if (c == null) { if (!cookie.exists()) continue; c = new Control(ctl, cookie); }
                    int[] got = new int[1];
                    String text = c.phase(got);
                    if (text != null && got[0] > pct) {
                        pct = got[0];
                        last = System.currentTimeMillis();
                        l.status(m, pct, text, false);
                        if (pct >= 100) { watch(p, () -> proc == p, () -> { stop(); onLost.run(); }); return; }
                    }
                } catch (IOException e) { if (c != null) c.close(); c = null; }
            }
        } catch (IOException e) {
            stop();
            throw e;
        } finally { if (c != null) c.close(); }
    }

    // Tor уже работал и упал сам: android 12+ сам убивает дочерние процессы, когда их много. Нашу остановку не путаем: stop() убирает proc раньше
    static Thread watch(Process p, java.util.function.BooleanSupplier ours, Runnable lost) {
        Thread t = new Thread(() -> {
            try { p.waitFor(); } catch (InterruptedException e) { return; }
            if (ours.getAsBoolean()) lost.run();
        }, "tor-watch");
        t.setDaemon(true);
        t.start();
        return t;
    }

    synchronized void stop() {
        if (proc != null) { proc.destroy(); proc = null; }
        if (port > 0) OnionHttp.drop(port);
        for (int p : lanePorts) OnionHttp.drop(p);
        port = 0;
        lanePorts = new int[0];
    }

    private static final class Control {
        private final Socket s;
        private final BufferedReader in;
        private final PrintWriter out;

        Control(int port, File cookie) throws IOException {
            s = new Socket();
            s.connect(new InetSocketAddress("127.0.0.1", port), 3000);
            s.setSoTimeout(5000);
            in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.US_ASCII));
            OutputStream o = s.getOutputStream();
            out = new PrintWriter(o, true);
            byte[] ck = Files.readAllBytes(cookie.toPath());
            StringBuilder hex = new StringBuilder();
            for (byte x : ck) hex.append(String.format("%02x", x));
            if (!send("AUTHENTICATE " + hex).startsWith("250")) throw new IOException("control: авторизация");
        }

        private String send(String cmd) throws IOException {
            out.print(cmd + "\r\n");
            out.flush();
            StringBuilder b = new StringBuilder();
            for (String line; (line = in.readLine()) != null; ) {
                b.append(line).append("\r\n");
                if (line.length() >= 4 && line.charAt(3) == ' ') break;
            }
            return b.toString();
        }

        String phase(int[] pct) throws IOException {
            Matcher m = PHASE.matcher(send("GETINFO status/bootstrap-phase"));
            if (!m.find()) return null;
            pct[0] = Integer.parseInt(m.group(1));
            return m.group(2);
        }

        void close() { try { s.close(); } catch (IOException ignored) { } }
    }
}
