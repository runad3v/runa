package net.lowvisibility.runa;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import org.json.JSONObject;
import org.junit.Test;

public class ReleaseTest {
    private static final Path WEB = Paths.get("src/main/assets/web");

    private static String read(Path p) throws Exception { return new String(Files.readAllBytes(p), StandardCharsets.UTF_8); }

    private static Release.Keys keys() throws Exception { return Release.keys(read(WEB.resolve("sw.js"))); }

    @Test public void bundledReleaseVerifies() throws Exception {
        Release r = Release.parse(keys(), read(WEB.resolve("release.json")));
        assertTrue(r.v >= 52);
        assertTrue(r.files.containsKey("app.html"));
        assertTrue(r.headers.containsKey("Content-Security-Policy"));
        assertTrue(r.journal.startsWith("https://"));
        for (String f : r.files.keySet()) {
            assertTrue(f, Release.safeName(f));
            assertEquals(f, r.files.get(f), Release.sha256Hex(Files.readAllBytes(WEB.resolve(f))));
        }
    }

    @Test public void tamperedReleaseFails() throws Exception {
        JSONObject rel = new JSONObject(read(WEB.resolve("release.json")));
        String m = rel.getString("m");
        rel.put("m", m.replaceFirst("\"v\":(\\d+)", "\"v\":999"));
        try { Release.parse(keys(), rel.toString()); fail("подделанный номер выпуска прошёл"); } catch (Exception e) { assertTrue(e.getMessage().contains("подпись")); }
        JSONObject half = new JSONObject(read(WEB.resolve("release.json")));
        String q = half.getString("q");
        half.put("q", (q.charAt(0) == 'A' ? "B" : "A") + q.substring(1));
        try { Release.parse(keys(), half.toString()); fail("битая подпись ML-DSA прошла"); } catch (Exception e) { assertTrue(e.getMessage().contains("подпись")); }
    }

    @Test public void journalMustListRelease() throws Exception {
        Release r = Release.parse(keys(), read(WEB.resolve("release.json")));
        Release.listed("1 " + "0".repeat(64) + "\n" + r.v + " " + r.mh + "\n", r);
        try { Release.listed(r.v + " " + "1".repeat(64) + "\n", r); fail("выпуск не из журнала прошёл"); } catch (Exception e) { assertTrue(e.getMessage().contains("журнал")); }
        try { Release.listed(r.v + " " + r.mh + "\n" + r.v + " " + "2".repeat(64) + "\n", r); fail("раздвоенный журнал прошёл"); } catch (Exception e) { assertTrue(e.getMessage().contains("раздвоен")); }
    }

    @Test public void signedApkDescription() throws Exception {
        Path sig = Paths.get("dist/runa-android-0.1.0.apk.sig.json");
        if (!Files.exists(sig)) return;
        JSONObject d = Release.signed(keys(), read(sig));
        assertEquals("0.1.0", d.getString("version"));
        JSONObject bad = new JSONObject(read(sig));
        bad.put("m", bad.getString("m").replace("0.1.0", "9.9.9"));
        try { Release.signed(keys(), bad.toString()); fail("подделанное описание прошло"); } catch (Exception e) { assertTrue(e.getMessage().contains("подпись")); }
    }

    @Test public void triesAgainByItself() throws Exception {
        assertEquals("связь уже была — возвращаемся быстро", 15_000, Tor.pause(true, 7));
        assertEquals("не вышло с первого раза — тоже пробуем сами", 60_000, Tor.pause(false, 0));
        assertEquals(120_000, Tor.pause(false, 1));
        assertEquals("дольше 10 минут не ждём", 600_000, Tor.pause(false, 50));
        assertFalse("петля и адрес без сети — это не интернет", Tor.outside(java.net.InetAddress.getByName("127.0.0.1")) || Tor.outside(java.net.InetAddress.getByName("fe80::1")));
        assertTrue(Tor.outside(java.net.InetAddress.getByName("10.0.2.16")));
    }

    @Test public void updateSurvivesBreak() throws Exception {
        Release.Keys k = keys();
        Release rel = Release.parse(k, read(WEB.resolve("release.json")));
        Release have = new Release(rel.v - 1, rel.journal, rel.mh, rel.raw);
        java.io.File user = Files.createTempDirectory("runa").toFile();
        java.util.concurrent.atomic.AtomicInteger n = new java.util.concurrent.atomic.AtomicInteger(), limit = new java.util.concurrent.atomic.AtomicInteger(40);
        Release.Getter site = url -> {
            if (n.incrementAndGet() > limit.get()) throw new java.io.IOException("обрыв");
            return Files.readAllBytes(WEB.resolve(url.substring("http://x/".length())));
        };
        Release.Getter journal = url -> (rel.v + " " + rel.mh + "\n").getBytes(StandardCharsets.UTF_8);
        try { Release.check(site, journal, "http://x", user, k, have); fail("обрыв не замечен"); } catch (Exception e) { assertTrue(String.valueOf(e.getMessage()), e.getMessage().contains("обрыв")); }
        n.set(0); limit.set(Integer.MAX_VALUE);
        assertEquals(rel.v, Release.check(site, journal, "http://x", user, k, have));
        assertTrue("качается заново: " + n.get(), n.get() > 10 && n.get() < rel.files.size() - 20);
        for (String f : rel.files.keySet()) assertEquals(f, rel.files.get(f), Release.sha256Hex(Files.readAllBytes(user.toPath().resolve("releases/" + rel.v + "/" + f))));
        Release.wipe(user);
    }

    @Test public void bigFileContinues() throws Exception {
        byte[] body = new byte[9_500_000];
        new java.util.Random(5).nextBytes(body);
        java.io.File dst = new java.io.File(Files.createTempDirectory("runa").toFile(), "a.apk");
        long[] sent = new long[1];
        int[] left = { 2 };
        Release.Piece net = (from, to) -> {
            if (left[0]-- <= 0) throw new java.io.IOException("обрыв");
            sent[0] += to - from;
            return java.util.Arrays.copyOfRange(body, (int) from, (int) to);
        };
        try { Release.pull(net, body.length, Release.sha256Hex(body), dst, 1); fail("обрыв не замечен"); } catch (java.io.IOException e) { assertTrue(e.getMessage().contains("обрыв")); }
        assertFalse(dst.exists());
        left[0] = Integer.MAX_VALUE;
        Release.pull(net, body.length, Release.sha256Hex(body), dst, 1);
        assertEquals("скачано лишнее", body.length, sent[0]);
        assertEquals(Release.sha256Hex(body), Release.sha256Hex(Files.readAllBytes(dst.toPath())));
        java.io.File poor = new java.io.File(dst.getParentFile(), "c.apk");   // крупные куски на плохой связи рвутся всегда
        Release.pull((from, to) -> { if (to - from > 600_000) throw new java.io.IOException("обрыв"); return java.util.Arrays.copyOfRange(body, (int) from, (int) to); }, body.length, Release.sha256Hex(body), poor, 1);
        assertEquals(body.length, poor.length());
        java.io.File bad = new java.io.File(dst.getParentFile(), "b.apk");
        try { Release.pull(net, body.length, "a".repeat(64), bad, 1); fail("чужой файл прошёл"); } catch (java.io.IOException e) { assertTrue(e.getMessage().contains("не сходится")); }
        assertFalse(bad.exists());
        assertFalse(new java.io.File(bad.getPath() + ".part").exists());
        Release.wipe(dst.getParentFile());
    }

    @Test public void downloadedOnce() throws Exception {
        Release.Keys k = keys();
        Release rel = Release.parse(k, read(WEB.resolve("release.json")));
        Release have = new Release(rel.v - 1, rel.journal, rel.mh, rel.raw);
        java.io.File user = Files.createTempDirectory("runa").toFile();
        int[] n = new int[1];
        Release.Getter site = url -> { n[0]++; return Files.readAllBytes(WEB.resolve(url.substring("http://x/".length()))); };
        Release.Getter journal = url -> (rel.v + " " + rel.mh + "\n").getBytes(StandardCharsets.UTF_8);
        assertEquals(rel.v, Release.check(site, journal, "http://x", user, k, have));
        assertTrue(n[0] > 5);
        n[0] = 0;
        assertEquals(rel.v, Release.check(site, journal, "http://x", user, k, have));
        assertEquals("уже скачанный выпуск качается ещё раз", 1, n[0]);
        Files.write(user.toPath().resolve("releases/" + rel.v + "/app.html"), new byte[] { 1 });
        assertEquals(rel.v, Release.check(site, journal, "http://x", user, k, have));
        assertTrue("испорченный выпуск не скачан заново", n[0] > 5);
        Release.wipe(user);
    }

    @Test public void torDeathIsNoticed() throws Exception {
        int[] lost = new int[1];
        Process p = new ProcessBuilder(System.getProperty("java.home") + "/bin/java", "-version").start();
        Tor.watch(p, () -> true, () -> lost[0]++).join(20000);
        assertEquals(1, lost[0]);
        Tor.watch(p, () -> false, () -> lost[0]++).join(20000);
        assertEquals("нашу остановку приняли за падение", 1, lost[0]);
    }

    @Test public void installedApkIsNotKept() throws Exception {
        java.io.File dir = Files.createTempDirectory("runa").toFile();
        for (String n : new String[] { "runa-android-0.1.5.apk", "runa-android-0.1.6.apk", "runa-android-0.1.4.apk.part", "runa-android-0.1.10.apk", "runa-android-0.1.7.apk.part" }) Files.write(dir.toPath().resolve(n), new byte[] { 1 });
        Release.sweep(dir, "0.1.6");
        String[] left = dir.list();
        java.util.Arrays.sort(left);
        assertEquals("новее установленной остаются, поставленная и старые стёрты", java.util.Arrays.asList("runa-android-0.1.10.apk", "runa-android-0.1.7.apk.part"), java.util.Arrays.asList(left));
        Release.sweep(new java.io.File(dir, "нет"), "0.1.6");
        Release.wipe(dir);
    }

    @Test public void versions() {
        assertTrue(Release.newer("0.1.1", "0.1.0"));
        assertTrue(Release.newer("0.2", "0.1.9"));
        assertTrue(Release.newer("1.0.0", "0.9.9"));
        assertFalse(Release.newer("0.1.0", "0.1.0"));
        assertFalse(Release.newer("0.1.0", "0.1.1"));
        assertFalse(Release.newer("0.1", "0.1.0"));
    }

    @Test public void names() {
        assertTrue(Release.safeName("js/chat-ui.js"));
        assertFalse(Release.safeName("../x"));
        assertFalse(Release.safeName("/etc/passwd"));
        assertFalse(Release.safeName("a\\b"));
        assertFalse(Release.safeName(""));
    }

    @Test public void bridges() {
        assertEquals(2, Tor.parseBridges("Bridge obfs4 1.2.3.4:5 X cert=y\njunk\nwebtunnel [::1]:443 Y url=https://a").size());
        assertEquals("direct", Tor.order(null, false, false).get(0));
        assertEquals("custom", Tor.order("obfs4", true, true).get(0));
        assertEquals("obfs4", Tor.order("obfs4", true, false).get(0));
        assertEquals("fresh", Tor.order("obfs4", true, false).get(1));
    }
}
