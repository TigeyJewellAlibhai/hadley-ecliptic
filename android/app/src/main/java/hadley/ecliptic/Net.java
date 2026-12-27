package hadley.ecliptic;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;
import java.io.IOException;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Inet4Address;
import java.net.InterfaceAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;

/** Connections to the camera. Its own Wi-Fi has no internet, so without being told Android would send them over mobile data. */
final class Net {
    private final Page page; private final ConnectivityManager networks; private final WifiManager radio;
    private ConnectivityManager.NetworkCallback watch; private volatile Network wifi; private WifiManager.WifiLock full; private WifiManager.MulticastLock multi;
    private final Map<Integer, Tcp> tcp = new ConcurrentHashMap<>(); private final Map<Integer, Udp> udp = new ConcurrentHashMap<>();
    Net(Page page) { this.page = page; networks = page.app.getSystemService(ConnectivityManager.class); radio = page.app.getSystemService(WifiManager.class); }

    /** Holds on to the Wi-Fi, whether it has internet or not. Without any Wi-Fi, connections go the usual way, for a camera on the phone's own hotspot. */
    @SuppressWarnings("deprecation")
    void wifiOn() throws InterruptedException {
        CountDownLatch there = new CountDownLatch(1);
        synchronized (this) {
            if (watch != null) return;
            if (radio != null) { full = radio.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "HadleyEcliptic:camera"); full.acquire(); multi = radio.createMulticastLock("HadleyEcliptic:find"); multi.acquire(); }
            watch = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { wifi = n; there.countDown(); }
                @Override public void onLost(Network n) { if (n.equals(wifi)) wifi = null; }
            };
            networks.requestNetwork(new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), watch);
        }
        there.await(3, TimeUnit.SECONDS);
    }
    synchronized void wifiOff() { if (watch != null) networks.unregisterNetworkCallback(watch); watch = null; wifi = null; if (full != null) { full.release(); multi.release(); full = null; } }
    static JSONArray addresses() throws IOException {
        JSONArray out = new JSONArray();
        for (NetworkInterface i : Collections.list(NetworkInterface.getNetworkInterfaces())) if (i.isUp() && !i.isLoopback() && !i.isPointToPoint() && !i.getName().matches("(rmnet|ccmni|pdp|dummy).*")) for (InterfaceAddress a : i.getInterfaceAddresses()) if (a.getAddress() instanceof Inet4Address) out.put(a.getAddress().getHostAddress());
        return out;
    }
    private static NetworkInterface owner(String address) throws IOException { return NetworkInterface.getByInetAddress(InetAddress.getByName(address)); }

    // ---- TCP
    void tcpOpen(int id, String host, int port) { Tcp t = new Tcp(id); tcp.put(id, t); page.work.execute(() -> t.run(host, port)); }
    void tcpWrite(int id, byte[] b) { Tcp t = tcp.get(id); if (t != null) t.write(b); }
    void tcpClose(int id) { Tcp t = tcp.remove(id); if (t != null) t.close(); }
    void closeAll() { for (int id : tcp.keySet()) tcpClose(id); for (int id : udp.keySet()) udpClose(id); }

    private final class Tcp {
        final int id; private volatile Socket socket; private volatile boolean closed; private final ExecutorService out = Executors.newSingleThreadExecutor();
        private final Semaphore room = new Semaphore(4); // pieces on their way to the page, so that a large file does not fill the memory
        Tcp(int id) { this.id = id; }
        void run(String host, int port) {
            boolean open = false;
            try {
                Network n = wifi; Socket s = socket = n != null ? n.getSocketFactory().createSocket() : new Socket(); if (closed) { s.close(); return; }
                s.setTcpNoDelay(true); s.setKeepAlive(true); s.connect(new InetSocketAddress(InetAddress.getByName(host), port), 10000); open = true; page.event("tcp", id, "open");
                InputStream in = s.getInputStream(); byte[] b = new byte[393216];
                for (int size; (size = in.read(b)) >= 0; ) {
                    // Each piece costs the page some time, however small it is. What comes in while it is busy goes over together.
                    room.acquire();
                    for (int more; size < b.length && in.available() > 0 && (more = in.read(b, size, b.length - size)) > 0; ) size += more;
                    page.event(v -> room.release(), "tcp", id, "data", Page.text(b, size));
                }
                finish("close", null, null);
            } catch (IOException | InterruptedException e) { finish("error", String.valueOf(e.getMessage()), code(e, open)); }
        }
        private void finish(String what, String text, String code) { if (!closed) page.event("tcp", id, what, text, code); tcp.remove(id); close(); }
        void write(byte[] b) { if (!closed) out.execute(() -> { try { Socket s = socket; if (s != null) { s.getOutputStream().write(b); s.getOutputStream().flush(); } } catch (IOException e) { /* the reading side reports it */ } }); }
        void close() { if (closed) return; closed = true; out.shutdown(); room.release(1000); page.work.execute(() -> { try { if (!out.awaitTermination(500, TimeUnit.MILLISECONDS)) out.shutdownNow(); } catch (InterruptedException e) { /* closing anyway */ } try { if (socket != null) socket.close(); } catch (IOException e) { /* gone */ } }); }
    }
    /** Node's names for what went wrong, which app/camera knows. */
    private static String code(Exception e, boolean open) {
        String m = String.valueOf(e.getMessage());
        for (String c : new String[] {"ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET"}) if (m.contains(c)) return c;
        return open ? "ECONNRESET" : e instanceof SocketTimeoutException ? "ETIMEDOUT" : e instanceof NoRouteToHostException ? "EHOSTUNREACH" : "ECONNREFUSED";
    }

    // ---- UDP, to look for the camera. Everything on one socket happens in the order in which the page asked for it.
    private interface Job { void run(MulticastSocket s) throws IOException; }
    private final class Udp {
        final ExecutorService turn = Executors.newSingleThreadExecutor(); volatile MulticastSocket socket;
        void add(Job j) { turn.execute(() -> { try { if (socket != null) j.run(socket); } catch (IOException e) { /* this network does not do that */ } }); }
    }
    void udpOpen(int id, int port) {
        Udp u = new Udp(); udp.put(id, u);
        u.turn.execute(() -> {
            try { MulticastSocket s = new MulticastSocket(null); s.setReuseAddress(true); s.bind(new InetSocketAddress(port)); Network n = wifi; if (n != null) n.bindSocket(s); u.socket = s; } catch (IOException e) { return; }
            page.work.execute(() -> { byte[] b = new byte[4096]; try { for (;;) { DatagramPacket p = new DatagramPacket(b, b.length); u.socket.receive(p); page.event("udp", id, Page.text(b, p.getLength()), p.getAddress().getHostAddress()); } } catch (IOException e) { /* closed */ } });
        });
    }
    private void udp(int id, Job j) { Udp u = udp.get(id); if (u != null) u.add(j); }
    void udpVia(int id, String address) { udp(id, s -> { NetworkInterface i = owner(address); if (i != null) s.setNetworkInterface(i); }); }
    void udpJoin(int id, String group, String address) { udp(id, s -> s.joinGroup(new InetSocketAddress(InetAddress.getByName(group), 0), owner(address))); }
    void udpSend(int id, byte[] b, int port, String host) { udp(id, s -> s.send(new DatagramPacket(b, b.length, InetAddress.getByName(host), port))); }
    void udpClose(int id) { Udp u = udp.remove(id); if (u == null) return; u.add(MulticastSocket::close); u.turn.shutdown(); }
}
