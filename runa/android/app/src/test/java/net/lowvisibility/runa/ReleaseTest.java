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
