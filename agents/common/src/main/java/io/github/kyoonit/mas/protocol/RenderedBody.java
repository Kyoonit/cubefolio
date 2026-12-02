package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** {@code rendered}: the image of a job is written under its final name (AGENT_PROTOCOL.md, section 4). */
public final class RenderedBody implements MessageBody {
    public final String job;
    /** Path relative to the session folder, as asked in {@code render.out}. */
    public final String file;
    public final long width;
    public final long height;
    /** Bounding box of the pixels whose alpha is above zero. */
    public final long boxX;
    public final long boxY;
    public final long boxW;
    public final long boxH;
    /** {@code sha256:} and 64 hexadecimal digits (imaging.PixelHash). */
    public final String pixelHash;
    /** Final pixels per block: size for inventory icons, the framing scale for block views. */
    public final double pixelsPerBlock;
    public final long durationMs;
    /** Snake_case codes, for example those of {@link Protocol#RENDER_WARNINGS}. */
    public final List<String> warnings;

    public RenderedBody(String job, String file, long width, long height, long boxX, long boxY, long boxW, long boxH,
            String pixelHash, double pixelsPerBlock, long durationMs, List<String> warnings) {
        this.job = job;
        this.file = file;
        this.width = width;
        this.height = height;
        this.boxX = boxX;
        this.boxY = boxY;
        this.boxW = boxW;
        this.boxH = boxH;
        this.pixelHash = pixelHash;
        this.pixelsPerBlock = pixelsPerBlock;
        this.durationMs = durationMs;
        this.warnings = Collections.unmodifiableList(new ArrayList<String>(warnings));
    }

    static RenderedBody read(Fields f) throws Fields.InvalidFieldException {
        String job = f.matching("job", Protocol.JOB_ID, Protocol.MAX_JOB_ID_LENGTH);
        String file = f.matching("file", Protocol.SESSION_FILE, Protocol.MAX_SESSION_FILE_LENGTH);
        long width = f.integer("width", 1, Long.MAX_VALUE);
        long height = f.integer("height", 1, Long.MAX_VALUE);
        Fields box = f.object("contentBox");
        long x = box.integer("x", 0, Long.MAX_VALUE);
        long y = box.integer("y", 0, Long.MAX_VALUE);
        long w = box.integer("w", 1, Long.MAX_VALUE);
        long h = box.integer("h", 1, Long.MAX_VALUE);
        String hash = f.matching("pixelHash", Protocol.PIXEL_HASH, Integer.MAX_VALUE);
        double pixelsPerBlock = f.object("scale").positive("pixelsPerBlock");
        long durationMs = f.integer("durationMs", 0, Long.MAX_VALUE);
        List<String> warnings = f.matchingEach("warnings", Protocol.SNAKE_CASE, Integer.MAX_VALUE);
        return new RenderedBody(job, file, width, height, x, y, w, h, hash, pixelsPerBlock, durationMs, warnings);
    }

    @Override
    public String type() {
        return "rendered";
    }

    @Override
    public JsonObject toJson() {
        JsonObject box = new JsonObject();
        box.addProperty("x", boxX);
        box.addProperty("y", boxY);
        box.addProperty("w", boxW);
        box.addProperty("h", boxH);
        JsonObject scale = new JsonObject();
        scale.addProperty("pixelsPerBlock", pixelsPerBlock);
        JsonArray codes = new JsonArray();
        for (String warning : warnings) {
            codes.add(new JsonPrimitive(warning));
        }
        JsonObject json = new JsonObject();
        json.addProperty("job", job);
        json.addProperty("file", file);
        json.addProperty("width", width);
        json.addProperty("height", height);
        json.add("contentBox", box);
        json.addProperty("pixelHash", pixelHash);
        json.add("scale", scale);
        json.addProperty("durationMs", durationMs);
        json.add("warnings", codes);
        return json;
    }
}
