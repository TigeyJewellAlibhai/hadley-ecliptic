package hadley.ecliptic;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.FrameLayout;
import java.util.HashMap;
import java.util.Map;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

/** The window. The page in it lives on in {@link Page} when Android takes the window away. */
public class MainActivity extends Activity {
    private final Map<Integer, Consumer<Boolean>> permissions = new HashMap<>();
    private final Map<Integer, BiConsumer<Integer, Intent>> results = new HashMap<>();
    private int next = 1;
    private Page page;
    private FrameLayout frame;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        frame = new FrameLayout(this);
        frame.setBackgroundColor(getColor(R.color.panel));
        // The page stays clear of the status bar, the navigation bar, the camera hole and the keyboard.
        frame.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
            } else v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in;
        });
        setContentView(frame);
        attach();
    }

    private void attach() {
        page = Page.get(this, BuildConfig.DEBUG && getIntent().getBooleanExtra("demo", false));
        page.attach(this);
        ViewGroup old = (ViewGroup) page.web.getParent();
        if (old != null) old.removeView(page.web);
        frame.addView(page.web, new FrameLayout.LayoutParams(-1, -1));
    }
    /** The page's process ended. Starts a new page in the same window. */
    void restart() { frame.removeAllViews(); attach(); page.event("away", false); }

    @Override protected void onStart() { super.onStart(); page.setAway(false); }
    @Override protected void onStop() { page.setAway(true); super.onStop(); }
    @Override protected void onDestroy() { frame.removeAllViews(); page.detach(this); super.onDestroy(); }
    @Override public void onBackPressed() { page.event("back"); }

    void night(boolean on) {
        getWindow().getDecorView().setSystemUiVisibility(on ? View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY : 0);
    }
    void awake(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    /** Asks for what is still missing of these permissions. The answer is whether at least one of them was given. */
    void permit(String[] names, Consumer<Boolean> then) {
        for (String n : names) if (checkSelfPermission(n) == 0 && names.length == 1) { then.accept(true); return; }
        boolean all = true;
        for (String n : names) all &= checkSelfPermission(n) == 0;
        if (all) { then.accept(true); return; }
        permissions.put(++next, then);
        requestPermissions(names, next);
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] given) {
        Consumer<Boolean> then = permissions.remove(code);
        if (then == null) return;
        boolean any = false;
        for (String n : names) any |= checkSelfPermission(n) == 0;
        then.accept(any);
    }
    void open(Intent intent, BiConsumer<Integer, Intent> then) {
        results.put(++next, then);
        try { startActivityForResult(intent, next); } catch (RuntimeException e) { results.remove(next); then.accept(RESULT_CANCELED, null); }
    }
    @Override protected void onActivityResult(int code, int result, Intent data) {
        BiConsumer<Integer, Intent> then = results.remove(code);
        if (then != null) then.accept(result, data);
    }
}
