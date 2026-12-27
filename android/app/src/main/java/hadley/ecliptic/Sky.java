package hadley.ecliptic;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.hardware.display.DisplayManager;
import android.os.Handler;
import android.os.HandlerThread;
import android.view.Display;
import android.view.Surface;
import java.util.Locale;

/** Which way the phone points. Android works that out from the gyroscope, the accelerometer and the compass together. */
final class Sky implements SensorEventListener {
    private final SensorManager sensors; private final Display display; private Handler thread;
    private volatile float[] turn; private volatile int accuracy = 3;
    Sky(Context app) {
        sensors = (SensorManager) app.getSystemService(Context.SENSOR_SERVICE);
        display = ((DisplayManager) app.getSystemService(Context.DISPLAY_SERVICE)).getDisplay(Display.DEFAULT_DISPLAY);
    }
    synchronized boolean on(boolean yes) {
        sensors.unregisterListener(this); turn = null; if (!yes) return true;
        Sensor s = sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR); if (s == null) s = sensors.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR); // the second one does without a gyroscope
        if (s == null) return false;
        if (thread == null) { HandlerThread t = new HandlerThread("sensors"); t.start(); thread = new Handler(t.getLooper()); }
        return sensors.registerListener(this, s, SensorManager.SENSOR_DELAY_GAME, thread);
    }
    @Override public void onSensorChanged(SensorEvent e) {
        float[] v = new float[Math.min(4, e.values.length)], r = new float[9]; System.arraycopy(e.values, 0, v, 0, v.length); SensorManager.getRotationMatrixFromVector(r, v); turn = r; accuracy = e.accuracy;
    }
    @Override public void onAccuracyChanged(Sensor s, int a) { accuracy = a; }

    /** Where the back and the top of the screen point, each as east, north and up, then the accuracy from 0 to 3. */
    String attitude() {
        float[] r = turn; if (r == null) return "";
        int col = 1, sign = 1; // the top of the screen is this axis of the phone
        switch (display.getRotation()) { case Surface.ROTATION_90: col = 0; sign = -1; break; case Surface.ROTATION_180: sign = -1; break; case Surface.ROTATION_270: col = 0; break; default: }
        return String.format(Locale.ROOT, "%.5f,%.5f,%.5f,%.5f,%.5f,%.5f,%d", -r[2], -r[5], -r[8], sign * r[col], sign * r[col + 3], sign * r[col + 6], accuracy);
    }
}
