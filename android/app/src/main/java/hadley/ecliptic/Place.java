package hadley.ecliptic;

import android.annotation.SuppressLint;
import android.content.Context;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONException;
import org.json.JSONObject;

/** Where the phone is, asked once. Runs on the main thread. */
final class Place {
    @SuppressLint("MissingPermission") // asked for in Page
    static void find(Context app, Page.Answer back) {
        LocationManager m = (LocationManager) app.getSystemService(Context.LOCATION_SERVICE);
        if (m == null) { back.give(null, new Exception("This phone does not know where it is")); return; }
        if (Build.VERSION.SDK_INT >= 28 && !m.isLocationEnabled()) { back.give(null, new Exception("Location is turned off")); return; }
        Location best = null;
        for (String p : m.getProviders(true)) try { Location l = m.getLastKnownLocation(p); if (l != null && (best == null || l.getTime() > best.getTime())) best = l; } catch (SecurityException e) { /* only the rough location is allowed */ }
        if (best != null && System.currentTimeMillis() - best.getTime() < 600000 && best.getAccuracy() < 5000) { give(back, best); return; }
        Location old = best; boolean[] done = {false}; Handler wait = new Handler(Looper.getMainLooper());
        LocationListener ear = new LocationListener() {
            @Override public void onLocationChanged(Location l) { if (done[0]) return; done[0] = true; m.removeUpdates(this); give(back, l); }
            @Override public void onProviderDisabled(String p) {} @Override public void onProviderEnabled(String p) {} @Override public void onStatusChanged(String p, int s, Bundle b) {}
        };
        int asked = 0;
        for (String p : m.getProviders(true)) if (!LocationManager.PASSIVE_PROVIDER.equals(p)) try { m.requestLocationUpdates(p, 0, 0, ear, Looper.getMainLooper()); asked++; } catch (SecurityException | IllegalArgumentException e) { /* not allowed for this one */ }
        wait.postDelayed(() -> { if (done[0]) return; done[0] = true; m.removeUpdates(ear); if (old != null) give(back, old); else back.give(null, new Exception("The phone could not work out where it is")); }, asked > 0 ? 25000 : 0);
    }
    private static void give(Page.Answer back, Location l) {
        try { back.give(new JSONObject().put("lat", l.getLatitude()).put("lon", l.getLongitude()).put("accuracy", l.getAccuracy()), null); } catch (JSONException e) { back.give(null, e); }
    }
}
