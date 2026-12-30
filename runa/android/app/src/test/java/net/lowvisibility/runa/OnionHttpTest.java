package net.lowvisibility.runa;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class OnionHttpTest {
    private ServerSocket tor;
    private final List<String> logins = new CopyOnWriteArrayList<>();
    private volatile long reply = 2;
    private volatile String extra = "";

    @Before public void up() throws Exception {
        tor = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(() -> { try { while (true) { Socket s = tor.accept(); Thread w = new Thread(() -> serve(s)); w.setDaemon(true); w.start(); } } catch (IOException ignored) { } });
        t.setDaemon(true);
        t.start();
        OnionHttp.renew();
    }

    @After public void down() throws Exception { tor.close(); }

    private void serve(Socket s) {
        try (Socket x = s) {
            DataInputStream in = new DataInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            in.readByte();
            byte[] ways = new byte[in.readUnsignedByte()];
            in.readFully(ways);
            if (ways.length != 1 || ways[0] != 2) { logins.add("без входа"); return; }
            out.write(new byte[] { 5, 2 });
            in.readByte();
            byte[] u = new byte[in.readUnsignedByte()]; in.readFully(u);
            byte[] p = new byte[in.readUnsignedByte()]; in.readFully(p);
            logins.add(new String(u, StandardCharsets.US_ASCII) + ":" + new String(p, StandardCharsets.US_ASCII));
            out.write(new byte[] { 1, 0 });
            in.readFully(new byte[4]);
            in.readFully(new byte[in.readUnsignedByte() + 2]);
            out.write(new byte[] { 5, 0, 0, 1, 0, 0, 0, 0, 0, 0 });
            while (true) {
                StringBuilder head = new StringBuilder();
                while (head.indexOf("\r\n\r\n") < 0) head.append((char) in.readUnsignedByte());
                out.write(("HTTP/1.1 200 OK\r\n" + extra + "Content-Length: " + reply + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                byte[] block = new byte[65536];
                for (long left = reply; left > 0; left -= block.length) out.write(block, 0, (int) Math.min(left, block.length));
                out.flush();
            }
        } catch (IOException ignored) { }
    }

    private OnionHttp.Res ask(String lane) throws IOException {
        return OnionHttp.request(tor.getLocalPort(), lane, "a.onion", 80, false, "GET", "/q/poll", Map.of(), null, 5000, OnionHttp.MAX_MAIL);
    }

    @Test public void everyLaneHasItsOwnLogin() throws Exception {
        ask("lane0"); ask("lane0"); ask("lane1"); ask("update");
        assertEquals(3, logins.size());
        for (String l : logins) assertTrue(l, l.matches("(lane0|lane1|update):[A-Za-z0-9_-]{32}"));
        assertEquals("lane0", logins.get(0).split(":")[0]);
        assertEquals("lane1", logins.get(1).split(":")[0]);
    }

    @Test public void wipeStartsNewConnectionsAndNewPassword() throws Exception {
        ask("lane0");
        OnionHttp.renew();
        ask("lane0");
        assertEquals("соединение прежнего профиля взято снова", 2, logins.size());
        assertNotEquals(logins.get(0), logins.get(1));
    }

    @Test public void hugeReplyIsRefused() throws Exception {
        reply = 90L << 20;
        try { ask("lane0"); fail("ответ на 90 МБ принят"); } catch (IOException e) { assertTrue(e.getMessage(), e.getMessage().contains("большой")); }
        reply = 2;
        assertEquals(200, ask("lane0").status);
    }

    @Test public void brokenReplyIsAnOrdinaryFailure() throws Exception {
        extra = "Transfer-Encoding: chunked\r\nX: ";
        try { ask("lane0"); fail("мусор принят"); } catch (IOException e) { assertFalse(e.getMessage().isEmpty()); }
    }

    @Test public void withheldApp() {
        long h = 3600_000L;
        assertEquals("0.1.8", Release.listedApp("{\"windows\":\"0.2.8\",\"android\":\"0.1.8\"}", "0.1.7"));
        assertEquals("", Release.listedApp("{\"android\":\"0.1.7\"}", "0.1.7"));
        assertEquals("", Release.listedApp("{\"android\":\"../x\"}", "0.1.7"));
        assertEquals("", Release.listedApp("мусор", "0.1.7"));
        assertFalse(Release.appHeld("0.1.8", "0.1.8", 10 * h, 11 * h));
        assertTrue(Release.appHeld("0.1.8", "0.1.8", 10 * h, 16 * h));
        assertFalse(Release.appHeld("0.1.9", "0.1.8", 10 * h, 16 * h));
        assertFalse(Release.appHeld("", "", 10 * h, 16 * h));
    }

    @Test public void withheldRelease() {
        String a = "a".repeat(64), b = "b".repeat(64);
        int top = Release.top("77 " + a + "\n78 " + b + "\n999 короткий\n");
        long h = 3600_000L;
        assertEquals(78, top);
        assertFalse(Release.withheld(top, 77, 0, 10 * h));
        assertFalse(Release.withheld(top, 77, 10 * h, 10 * h + 60_000));
        assertTrue(Release.withheld(top, 77, 10 * h, 16 * h));
        assertFalse(Release.withheld(top, 78, 10 * h, 16 * h));
    }
}
