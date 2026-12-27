package hadley.ecliptic;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.os.ParcelUuid;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.UUID;

/** The Bluetooth link to the mount: the Nordic UART layout, the same as in firmware/src/main.cpp. */
@SuppressLint("MissingPermission") // asked for in Page
@SuppressWarnings("deprecation") // the newer calls need Android 13
final class Ble {
    private static UUID id(int n) { return UUID.fromString("6e40000" + n + "-b5a3-f393-e0a9-e50e24dcca9e"); }
    private static final UUID SERVICE = id(1), RX = id(2), TX = id(3), CONFIG = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private final Page page; private ScanCallback scan; private Link link;
    Ble(Page page) { this.page = page; }

    BluetoothAdapter radio() { BluetoothManager m = (BluetoothManager) page.app.getSystemService(Context.BLUETOOTH_SERVICE); return m == null ? null : m.getAdapter(); }

    synchronized void scan(Page.Answer back) {
        stopScan(); BluetoothLeScanner s = radio().getBluetoothLeScanner(); if (s == null) { back.give(null, new Exception("Bluetooth is turned off")); return; }
        scan = new ScanCallback() {
            @Override public void onScanResult(int type, ScanResult r) { ScanRecord d = r.getScanRecord(); page.event("bleFound", r.getDevice().getAddress(), d == null || d.getDeviceName() == null ? "" : d.getDeviceName()); }
            @Override public void onScanFailed(int code) { Log.w(Page.TAG, "scan failed " + code); }
        };
        try { s.startScan(Collections.singletonList(new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE)).build()), new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scan); back.give(null, null); }
        catch (RuntimeException e) { scan = null; back.give(null, new Exception("The phone could not look for the mount")); }
    }
    synchronized void stopScan() {
        if (scan == null) return; BluetoothLeScanner s = radio().getBluetoothLeScanner();
        try { if (s != null) s.stopScan(scan); } catch (RuntimeException e) { /* Bluetooth was turned off meanwhile */ } scan = null;
    }

    synchronized void connect(String address, Page.Answer back) {
        close(); Link l = link = new Link(address, back); l.gatt = radio().getRemoteDevice(address).connectGatt(page.app, false, l, BluetoothDevice.TRANSPORT_LE);
        if (l.gatt == null) l.gone("The phone could not connect");
    }
    synchronized void close() { Link l = link; link = null; if (l != null) l.end(); }
    synchronized void write(byte[] b, Page.Answer back) { if (link == null) back.give(null, new Exception("Not connected")); else link.write(b, back); }
    /** Shorter waits between packets, for a firmware update. */
    synchronized void fast() { if (link != null && link.gatt != null) link.gatt.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH); }
    /** Without the page, straight to the mount. */
    synchronized void stopMount() { if (link == null) return; link.write("\n0 stop\n".getBytes(StandardCharsets.UTF_8), (v, e) -> {}); Link l = link; link = null; page.ui.postDelayed(l::end, 500); }

    private final class Link extends BluetoothGattCallback {
        final String address; BluetoothGatt gatt; private Page.Answer opening, writing; private BluetoothGattCharacteristic rx; private boolean over;
        Link(String address, Page.Answer back) { this.address = address; opening = back; }

        private void say(Exception e) { Page.Answer o; synchronized (this) { o = opening; opening = null; } if (o != null) o.give(null, e); }
        private void written(Exception e) { Page.Answer w; synchronized (this) { w = writing; writing = null; } if (w != null) w.give(null, e); }
        void end() { boolean first; synchronized (this) { first = !over; over = true; } if (!first) return; if (gatt != null) { gatt.disconnect(); gatt.close(); } say(new Exception("Disconnected")); written(new Exception("Disconnected")); }
        void gone(String why) {
            boolean open; synchronized (this) { if (over) return; over = true; open = opening == null; } if (gatt != null) gatt.close();
            synchronized (Ble.this) { if (link == this) link = null; }
            say(new Exception(why)); written(new Exception(why)); if (open) page.event("bleClosed", address);
        }
        void write(byte[] b, Page.Answer back) {
            synchronized (this) { if (over || rx == null) { back.give(null, new Exception("Not connected")); return; } if (writing != null) { back.give(null, new Exception("The last write is still going")); return; } writing = back; }
            rx.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE); rx.setValue(b); send(0);
        }
        // Right after something else the phone can refuse a write for a moment.
        private void send(int tries) { if (over) return; if (gatt.writeCharacteristic(rx)) return; if (tries > 40) written(new Exception("The phone could not send")); else page.ui.postDelayed(() -> send(tries + 1), 10); }

        @Override public void onConnectionStateChange(BluetoothGatt g, int status, int state) {
            gatt = g; Log.i(Page.TAG, "mount: state " + state + ", status " + status);
            if (state == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) { if (!g.requestMtu(517) && !g.discoverServices()) gone("The phone could not talk to the mount"); }
            else if (state == BluetoothProfile.STATE_DISCONNECTED) gone("The mount did not answer over Bluetooth");
        }
        @Override public void onMtuChanged(BluetoothGatt g, int mtu, int status) { if (rx == null && !g.discoverServices()) gone("The phone could not talk to the mount"); }
        @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
            BluetoothGattService s = g.getService(SERVICE); BluetoothGattCharacteristic tx = s == null ? null : s.getCharacteristic(TX); if (rx != null) return; rx = s == null ? null : s.getCharacteristic(RX);
            BluetoothGattDescriptor d = tx == null ? null : tx.getDescriptor(CONFIG); if (rx == null || d == null) { gone("That is not a Hadley mount"); return; }
            g.setCharacteristicNotification(tx, true); d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE); if (!g.writeDescriptor(d)) gone("The phone could not talk to the mount");
        }
        @Override public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d, int status) { if (status == BluetoothGatt.GATT_SUCCESS) say(null); else gone("The phone could not talk to the mount"); }
        @Override public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic c, int status) { written(status == BluetoothGatt.GATT_SUCCESS ? null : new Exception("The mount did not take it")); }
        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic c) { byte[] b = c.getValue(); if (b != null && !over) page.event("bleData", address, Page.text(b)); }
    }
}
