package hadley.ecliptic;

import android.content.Context;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import org.json.JSONArray;
import org.json.JSONObject;

/** The app's own files, and nothing else on the phone. */
final class Files {
    final Context app; final File own, pictures;
    Files(Context app) {
        this.app = app; own = app.getFilesDir();
        // Android/media: other apps, such as the phone's gallery, can see the pictures, and no permission is needed.
        File[] media = app.getExternalMediaDirs(); File first = media.length > 0 ? media[0] : null;
        pictures = first != null ? first : new File(own, "pictures");
    }
    File at(String path) throws IOException, Page.Trouble {
        File f = new File(path).getCanonicalFile();
        for (File dir : new File[] {own, pictures}) { String d = dir.getCanonicalPath(); if (f.getPath().equals(d) || f.getPath().startsWith(d + "/")) return f; }
        throw new Page.Trouble("That is not one of the app's files", "EACCES");
    }
    private static Page.Trouble none(String path) { return new Page.Trouble("There is no " + path, "ENOENT"); }

    byte[] read(String path, long from, int size) throws Exception {
        if (path.startsWith("/www/")) try (InputStream in = app.getAssets().open(path.substring(1))) { return Page.all(in, 32 << 20); }
        File f = at(path); if (!f.isFile()) throw none(path);
        try (RandomAccessFile r = new RandomAccessFile(f, "r")) {
            long left = Math.max(0, r.length() - from); if (size < 0 && left > 100 << 20) throw new IOException("That file is too large");
            byte[] b = new byte[(int) (size < 0 ? left : Math.min(left, size))]; r.seek(from); r.readFully(b); return b;
        }
    }
    void write(String path, byte[] data, boolean add) throws Exception { try (FileOutputStream out = new FileOutputStream(at(path), add)) { out.write(data); } }
    boolean exists(String path) throws Exception { return at(path).exists(); }
    void mkdir(String path) throws Exception { File f = at(path); if (!f.isDirectory() && !f.mkdirs() && !f.isDirectory()) throw new IOException("The folder could not be made"); }
    void rename(String from, String to) throws Exception { if (!at(from).exists()) throw none(from); if (!at(from).renameTo(at(to))) throw new IOException("The file could not be renamed"); }
    void remove(String path) throws Exception { File f = at(path); if (f.isFile() && !f.delete()) throw new IOException("The file could not be removed"); }
    JSONObject stat(String path) throws Exception { File f = at(path); if (!f.exists()) throw none(path); return new JSONObject().put("mtimeMs", f.lastModified()).put("size", f.length()); }
    JSONArray list(String path) throws Exception {
        File[] all = at(path).listFiles(); if (all == null) throw none(path);
        JSONArray out = new JSONArray(); for (File f : all) out.put(new JSONObject().put("name", f.getName()).put("dir", f.isDirectory())); return out;
    }
}
