package net.lowvisibility.runa;

import android.content.res.AssetManager;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.bouncycastle.crypto.params.MLDSAParameters;
import org.bouncycastle.crypto.params.MLDSAPublicKeyParameters;
import org.bouncycastle.crypto.signers.MLDSASigner;
import org.json.JSONObject;

// Те же правила, что у загрузчика сайта (sw.js) и руны для Windows (desktop/verify.js): ECDSA P-256 и ML-DSA-65 ключами,
// зашитыми во встроенный sw.js; годится пара подписей сверху или в поле n; новый выпуск обязан быть в журнале.
final class Release {
    static final class Keys { PublicKey ec; byte[] pq; }

    final int v;
    final Map<String, String> files = new HashMap<>();
    final Map<String, String> headers = new LinkedHashMap<>();
    final String journal, mh, raw;
    File dir;

    private static final byte[] SPKI_P256 = hex("3059301306072a8648ce3d020106082a8648ce3d030107034200");

    Release(int v, String journal, String mh, String raw) { this.v = v; this.journal = journal; this.mh = mh; this.raw = raw; }

    static Keys keys(String swJs) throws Exception {
        Matcher pub = Pattern.compile("const PUB = '([A-Za-z0-9+/=]+)'").matcher(swJs), pq = Pattern.compile("const PQPUB = '([A-Za-z0-9+/=]+)'").matcher(swJs);
        if (!pub.find() || !pq.find()) throw new Exception("во встроенном sw.js нет ключей выпусков");
        byte[] point = Base64.getDecoder().decode(pub.group(1)), der = new byte[SPKI_P256.length + point.length];
        System.arraycopy(SPKI_P256, 0, der, 0, SPKI_P256.length);
        System.arraycopy(point, 0, der, SPKI_P256.length, point.length);
        Keys k = new Keys();
        k.ec = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(der));
        k.pq = Base64.getDecoder().decode(pq.group(1));
        return k;
    }

    private static byte[] derOf(byte[] p1363) {
        if (p1363.length != 64) return null;
        byte[] r = new BigInteger(1, java.util.Arrays.copyOfRange(p1363, 0, 32)).toByteArray(), s = new BigInteger(1, java.util.Arrays.copyOfRange(p1363, 32, 64)).toByteArray();
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        o.write(0x30); o.write(4 + r.length + s.length);
        o.write(0x02); o.write(r.length); o.write(r, 0, r.length);
        o.write(0x02); o.write(s.length); o.write(s, 0, s.length);
        return o.toByteArray();
    }

    private static boolean pair(Keys k, JSONObject x, String m) {
        if (x == null || !(x.opt("s") instanceof String) || !(x.opt("q") instanceof String)) return false;
        byte[] data = m.getBytes(StandardCharsets.UTF_8);
        try {
            byte[] der = derOf(Base64.getDecoder().decode(x.getString("s")));
            if (der == null) return false;
            Signature e = Signature.getInstance("SHA256withECDSA");
            e.initVerify(k.ec);
            e.update(data);
            if (!e.verify(der)) return false;
            MLDSASigner q = new MLDSASigner();
            q.init(false, new MLDSAPublicKeyParameters(MLDSAParameters.ml_dsa_65, k.pq));
            q.update(data, 0, data.length);
            return q.verifySignature(Base64.getDecoder().decode(x.getString("q")));
        } catch (Exception e) { return false; }
    }

    static JSONObject signed(Keys k, String text) throws Exception {
        JSONObject d = new JSONObject(text);
        String m = d.optString("m", null);
        if (m == null || (!pair(k, d, m) && !pair(k, d.optJSONObject("n"), m))) throw new Exception("подпись не сошлась");
        return new JSONObject(m);
    }

    static boolean newer(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            int p = i < x.length && x[i].matches("\\d{1,6}") ? Integer.parseInt(x[i]) : 0, q = i < y.length && y[i].matches("\\d{1,6}") ? Integer.parseInt(y[i]) : 0;
            if (p != q) return p > q;
        }
        return false;
    }

    // apk той же или прежней версии уже не нужен: его поставили или обогнали
    static void sweep(File dir, String have) {
        File[] all = dir.listFiles();
        if (all == null) return;
        for (File f : all) if (!newer(f.getName().replaceAll("^runa-android-|\\.apk(\\.part)?$", ""), have)) f.delete();
    }

    static Release parse(Keys k, String text) throws Exception {
        JSONObject rel = new JSONObject(text);
        String m = rel.optString("m", null);
        if (m == null) throw new Exception("release.json: формат");
        if (!pair(k, rel, m) && !pair(k, rel.optJSONObject("n"), m)) throw new Exception("подпись выпуска не сошлась");
        JSONObject man = new JSONObject(m), files = man.optJSONObject("files"), h = man.optJSONObject("h");
        if (!(man.opt("v") instanceof Integer) || files == null || !files.has("app.html")) throw new Exception("выпуск: состав");
        String j = man.optString("j", "");
        Release r = new Release(man.getInt("v"), j.startsWith("https://") ? j : "", sha256Hex(m.getBytes(StandardCharsets.UTF_8)), text);
        for (Iterator<String> it = files.keys(); it.hasNext(); ) { String f = it.next(); r.files.put(f, files.getString(f)); }
        if (h != null) for (Iterator<String> it = h.keys(); it.hasNext(); ) { String f = it.next(); r.headers.put(f, h.getString(f)); }
        return r;
    }

    static void listed(String journal, Release rel) throws Exception {
        Map<String, String> seen = new HashMap<>();
        for (String line : journal.split("\n")) {
            String[] p = line.trim().split("\\s+");
            if (p.length < 2 || !p[0].matches("\\d+") || !p[1].matches("[0-9a-f]{64}")) continue;
            if (seen.containsKey(p[0]) && !seen.get(p[0]).equals(p[1])) throw new Exception("журнал выпусков раздвоен");
            seen.put(p[0], p[1]);
        }
        if (!rel.mh.equals(seen.get(String.valueOf(rel.v)))) throw new Exception("выпуска нет в журнале");
    }

    static boolean safeName(String f) {
        return !f.isEmpty() && !f.startsWith("/") && !f.contains("..") && !f.contains("\\") && f.matches("[A-Za-z0-9._/-]+");
    }

    private boolean intact(File dir) throws IOException {
        for (Map.Entry<String, String> e : files.entrySet()) {
            File f = new File(dir, e.getKey());
            if (!safeName(e.getKey()) || !f.isFile() || !sha256Hex(Files.readAllBytes(f.toPath())).equals(e.getValue())) return false;
        }
        return true;
    }

    private static boolean downloaded(File userDir, Release rel) {
        try {
            File dir = new File(new File(userDir, "releases"), String.valueOf(rel.v));
            return new JSONObject(new String(Files.readAllBytes(new File(userDir, "current.json").toPath()), StandardCharsets.UTF_8)).getInt("v") == rel.v
                && rel.raw.equals(new String(Files.readAllBytes(new File(dir, "release.json").toPath()), StandardCharsets.UTF_8)) && rel.intact(dir);
        } catch (Exception e) { return false; }
    }

    // Встроенный выпуск лежит в APK (assets/web) и защищён подписью APK, обновлённый — в files/releases/<v>.
    static Release current(AssetManager am, File userDir, Keys k) throws Exception {
        Release best = parse(k, readAsset(am, "web/release.json"));
        try {
            int cur = new JSONObject(new String(Files.readAllBytes(new File(userDir, "current.json").toPath()), StandardCharsets.UTF_8)).getInt("v");
            File dir = new File(new File(userDir, "releases"), String.valueOf(cur));
            Release r = parse(k, new String(Files.readAllBytes(new File(dir, "release.json").toPath()), StandardCharsets.UTF_8));
            if (r.v == cur && r.v > best.v && r.intact(dir)) { r.dir = dir; best = r; }
        } catch (Exception ignored) { }
        return best;
    }

    interface Getter { byte[] get(String url) throws IOException; }

    // Связь через Tor рвётся часто: скачанное остаётся в .part, и в следующий раз качается только недостающее
    private static void fetchAll(Getter site, String siteBase, Release rel, File part) throws Exception {
        java.util.Queue<Map.Entry<String, String>> left = new java.util.concurrent.ConcurrentLinkedQueue<>(rel.files.entrySet());
        java.util.concurrent.atomic.AtomicReference<Exception> bad = new java.util.concurrent.atomic.AtomicReference<>();
        Thread[] crew = new Thread[6];
        for (int i = 0; i < crew.length; i++) {
            crew[i] = new Thread(() -> {
                for (Map.Entry<String, String> e; bad.get() == null && (e = left.poll()) != null; ) try {
                    File dst = new File(part, e.getKey());
                    if (dst.isFile() && sha256Hex(Files.readAllBytes(dst.toPath())).equals(e.getValue())) continue;
                    byte[] b = site.get(siteBase + "/" + e.getKey());
                    if (!sha256Hex(b).equals(e.getValue())) throw new Exception(e.getKey() + " не сходится с подписанным списком");
                    dst.getParentFile().mkdirs();
                    try (FileOutputStream o = new FileOutputStream(dst)) { o.write(b); }
                } catch (Exception x) { bad.compareAndSet(null, x); }
                catch (OutOfMemoryError x) { bad.compareAndSet(null, new IOException("не хватило памяти")); }
            }, "release-" + i);
            crew[i].start();
        }
        for (Thread t : crew) t.join();
        if (bad.get() != null) throw bad.get();
    }

    interface Piece { byte[] get(long from, long to) throws Exception; }

    // Большой файл — кусками, с места обрыва: связь хорошая — кусок растёт, рвётся — уменьшается, иначе на медленном мосту он не дойдёт никогда.
    // Верим только sha256 целого файла из подписанного описания.
    static void pull(Piece net, long size, String sha, File dst, long wait) throws Exception {
        File part = new File(dst.getPath() + ".part");
        dst.getParentFile().mkdirs();
        if (part.length() > size) part.delete();
        long piece = 1 << 20;
        for (int fails = 0; part.length() < size; ) try {
            long at = part.length(), to = Math.min(at + piece, size), t0 = System.currentTimeMillis();
            byte[] b = net.get(at, to);
            if (b.length != to - at) throw new IOException("обрыв");
            try (FileOutputStream o = new FileOutputStream(part, true)) { o.write(b); }
            fails = 0;
            if (System.currentTimeMillis() - t0 < 10_000) piece = Math.min(piece * 2, 4 << 20);
        } catch (Exception e) {
            piece = Math.max(piece / 4, 1 << 18);
            if (++fails >= 4) throw e;
            Thread.sleep(wait * fails);
        }
        if (part.length() != size || !sha256Hex(Files.readAllBytes(part.toPath())).equals(sha)) { part.delete(); throw new IOException("скачанный файл не сходится с подписью"); }
        if (!part.renameTo(dst)) throw new IOException("не переименовать " + dst.getName());
    }

    static int check(Getter site, Getter journal, String siteBase, File userDir, Keys k, Release have) throws Exception {
        String text = new String(site.get(siteBase + "/release.json"), StandardCharsets.UTF_8);
        Release rel = parse(k, text);
        if (rel.v <= have.v) return 0;
        if (downloaded(userDir, rel)) return rel.v;
        if (have.journal.isEmpty()) throw new Exception("у текущего выпуска нет журнала");
        listed(new String(journal.get(have.journal), StandardCharsets.UTF_8), rel);
        File root = new File(userDir, "releases"), part = new File(root, rel.v + ".part"), done = new File(root, String.valueOf(rel.v));
        for (String f : rel.files.keySet()) if (!safeName(f)) throw new Exception("странное имя файла в выпуске");
        fetchAll(site, siteBase, rel, part);
        try (FileOutputStream o = new FileOutputStream(new File(part, "release.json"))) { o.write(text.getBytes(StandardCharsets.UTF_8)); }
        wipe(done);
        if (!part.renameTo(done)) throw new Exception("не переименовать выпуск");
        try (FileOutputStream o = new FileOutputStream(new File(userDir, "current.json"))) { o.write(("{\"v\":" + rel.v + "}").getBytes(StandardCharsets.UTF_8)); }
        File[] old = root.listFiles();
        if (old != null) for (File d : old) if (!d.getName().equals(String.valueOf(rel.v)) && !d.getName().equals(String.valueOf(have.v))) wipe(d);
        return rel.v;
    }

    // Почта молчит о новом выпуске, а журнал на втором сервере его уже знает. Верим, только если
    // так продолжается несколько часов: при выкладке журнал пополняется чуть раньше сайта
    static int top(String journal) {
        int best = 0;
        for (String l : journal.split("\n")) if (l.trim().matches("\\d{1,6} [0-9a-f]{64}")) best = Math.max(best, Integer.parseInt(l.trim().split(" ")[0]));
        return best;
    }

    static boolean withheld(int top, int have, long since, long now) { return top > have && late(since, now); }

    private static boolean late(long since, long now) { return since > 0 && now - since > 5 * 3600_000L; }

    // О новой программе говорит второй сервер, а её номер есть и в подписанном выпуске с почты (apps.json).
    // Возвращает номер, если программа новее, чем стоит, иначе пустую строку
    static String listedApp(String appsJson, String have) {
        String v;
        try { v = new JSONObject(appsJson).optString("android", ""); } catch (Exception e) { return ""; }
        return v.matches("\\d{1,4}(\\.\\d{1,4}){1,3}") && newer(v, have) ? v : "";
    }

    static boolean appHeld(String listed, String was, long since, long now) { return !listed.isEmpty() && listed.equals(was) && late(since, now); }

    byte[] read(AssetManager am, String name) throws IOException {
        if (dir != null) return Files.readAllBytes(new File(dir, name).toPath());
        try (InputStream in = am.open("web/" + name)) { return in.readAllBytes(); }
    }

    boolean has(String name) { return files.containsKey(name) || name.equals("release.json") || name.equals("sw.js") || name.equals("sw-pq.js"); }

    static String readAsset(AssetManager am, String name) throws IOException {
        try (InputStream in = am.open(name)) { return new String(in.readAllBytes(), StandardCharsets.UTF_8); }
    }

    static void wipe(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) wipe(k);
        f.delete();
    }

    static String sha256Hex(byte[] b) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(b);
            StringBuilder s = new StringBuilder();
            for (byte x : d) s.append(String.format("%02x", x));
            return s.toString();
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    private static byte[] hex(String s) {
        byte[] b = new byte[s.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
        return b;
    }
}
