package net.lowvisibility.runa;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedDeque;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

// HTTP/1.1 через SOCKS5 Tor с именем узла (DNS — внутри Tor). Каждая дорожка — свой SocksPort: Tor не сводит их в одну цепочку.
// Соединения держатся открытыми по дорожке и адресу: новый поток к .onion — это лишний круг через шесть узлов.
final class OnionHttp {
    static final class Res { int status; Map<String, String> headers = new LinkedHashMap<>(); byte[] body = new byte[0]; }

    private static final long IDLE_MS = 45_000;
    private static final int MAX_BODY = 96 << 20;
    private static final Map<String, Deque<Conn>> POOL = new ConcurrentHashMap<>();

    private static final class Conn {
        final Socket raw, io;
        final InputStream in;
        final OutputStream out;
        long last;
        Conn(Socket raw, Socket io) throws IOException { this.raw = raw; this.io = io; in = new BufferedInputStream(io.getInputStream(), 16384); out = new BufferedOutputStream(io.getOutputStream(), 16384); }
        void close() { try { io.close(); } catch (IOException ignored) { } try { raw.close(); } catch (IOException ignored) { } }
    }

    static void drop(int socksPort) {
        String pre = socksPort + "|";
        for (Map.Entry<String, Deque<Conn>> e : POOL.entrySet()) if (e.getKey().startsWith(pre)) for (Conn c; (c = e.getValue().poll()) != null; ) c.close();
    }

    static Res request(int socksPort, String host, int port, boolean tls, String method, String path, Map<String, String> headers, byte[] body, int timeoutMs) throws IOException {
        String key = socksPort + "|" + host + "|" + port + "|" + tls;
        Deque<Conn> idle = POOL.computeIfAbsent(key, k -> new ConcurrentLinkedDeque<>());
        for (Conn c; (c = idle.pollFirst()) != null; ) {
            if (System.currentTimeMillis() - c.last > IDLE_MS || c.io.isClosed()) { c.close(); continue; }
            try { return exchange(c, idle, host, method, path, headers, body, timeoutMs); }
            catch (IOException stale) { c.close(); }
        }
        return exchange(open(socksPort, host, port, tls, timeoutMs), idle, host, method, path, headers, body, timeoutMs);
    }

    private static Conn open(int socksPort, String host, int port, boolean tls, int timeoutMs) throws IOException {
        Socket s = new Socket();
        try {
            s.connect(new InetSocketAddress("127.0.0.1", socksPort), 15000);
            s.setSoTimeout(timeoutMs);
            socks(s, host, port);
            Socket io = s;
            if (tls) {
                io = ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(s, host, port, true);
                ((SSLSocket) io).startHandshake();
                if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ((SSLSocket) io).getSession())) throw new IOException("tls: чужой сертификат");
            }
            return new Conn(s, io);
        } catch (IOException e) {
            try { s.close(); } catch (IOException ignored) { }
            throw e;
        }
    }

    private static Res exchange(Conn c, Deque<Conn> idle, String host, String method, String path, Map<String, String> headers, byte[] body, int timeoutMs) throws IOException {
        boolean ok = false;
        try {
            c.io.setSoTimeout(timeoutMs);
            StringBuilder h = new StringBuilder(method + " " + path + " HTTP/1.1\r\nHost: " + host + "\r\nConnection: keep-alive\r\n");
            for (Map.Entry<String, String> e : headers.entrySet()) h.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            if (body != null) h.append("Content-Length: ").append(body.length).append("\r\n");
            h.append("\r\n");
            c.out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
            if (body != null) c.out.write(body);
            c.out.flush();
            boolean[] reuse = new boolean[1];
            Res r = read(c.in, method.equals("HEAD"), reuse);
            ok = reuse[0];
            return r;
        } finally {
            if (ok) { c.last = System.currentTimeMillis(); idle.offerFirst(c); } else c.close();
        }
    }

    private static void socks(Socket s, String host, int port) throws IOException {
        OutputStream o = s.getOutputStream(); InputStream i = s.getInputStream();
        o.write(new byte[] { 5, 1, 0 }); o.flush();
        byte[] r = readN(i, 2);
        if (r[0] != 5 || r[1] != 0) throw new IOException("socks: приветствие");
        byte[] hb = host.getBytes(StandardCharsets.US_ASCII);
        if (hb.length > 255) throw new IOException("socks: имя");
        byte[] req = new byte[7 + hb.length];
        req[0] = 5; req[1] = 1; req[2] = 0; req[3] = 3; req[4] = (byte) hb.length;
        System.arraycopy(hb, 0, req, 5, hb.length);
        req[5 + hb.length] = (byte) (port >> 8); req[6 + hb.length] = (byte) port;
        o.write(req); o.flush();
        byte[] a = readN(i, 4);
        if (a[1] != 0) throw new IOException("socks: " + a[1]);
        int skip = a[3] == 1 ? 6 : a[3] == 4 ? 18 : (readN(i, 1)[0] & 0xff) + 2;
        readN(i, skip);
    }

    private static byte[] readN(InputStream in, int n) throws IOException {
        byte[] b = new byte[n]; int got = 0;
        while (got < n) { int k = in.read(b, got, n - got); if (k < 0) throw new IOException("обрыв"); got += k; }
        return b;
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0) { if (c == '\n') break; if (c != '\r') b.write(c); if (b.size() > 16384) throw new IOException("строка"); }
        if (c < 0 && b.size() == 0) throw new IOException("обрыв");
        return b.toString("ISO-8859-1");
    }

    private static Res read(InputStream in, boolean head, boolean[] reuse) throws IOException {
        Res r = new Res();
        String[] p = line(in).split(" ");
        if (p.length < 2 || !p[0].startsWith("HTTP/1.")) throw new IOException("ответ");
        r.status = Integer.parseInt(p[1]);
        for (String l; !(l = line(in)).isEmpty(); ) { int k = l.indexOf(':'); if (k > 0) r.headers.put(l.substring(0, k).trim().toLowerCase(), l.substring(k + 1).trim()); }
        boolean keep = !"close".equalsIgnoreCase(r.headers.getOrDefault("connection", "")) && p[0].equals("HTTP/1.1");
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (head || r.status == 204 || r.status == 304 || r.status / 100 == 1) {
            reuse[0] = keep;
        } else if ("chunked".equalsIgnoreCase(r.headers.getOrDefault("transfer-encoding", ""))) {
            for (;;) {
                int n = Integer.parseInt(line(in).split(";")[0].trim(), 16);
                if (n == 0) { while (!line(in).isEmpty()) { } break; }
                if (b.size() + n > MAX_BODY) throw new IOException("большой ответ");
                b.write(readN(in, n)); line(in);
            }
            reuse[0] = keep;
        } else if (r.headers.containsKey("content-length")) {
            int n = Integer.parseInt(r.headers.get("content-length"));
            if (n < 0 || n > MAX_BODY) throw new IOException("большой ответ");
            b.write(readN(in, n));
            reuse[0] = keep;
        } else {
            byte[] buf = new byte[8192]; int k;
            while ((k = in.read(buf)) > 0) { b.write(buf, 0, k); if (b.size() > MAX_BODY) throw new IOException("большой ответ"); }
            reuse[0] = false;
        }
        r.body = b.toByteArray();
        return r;
    }
}
