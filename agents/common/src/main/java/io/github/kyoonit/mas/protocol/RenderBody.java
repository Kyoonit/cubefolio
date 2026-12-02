package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

/** {@code render}: one job (AGENT_PROTOCOL.md, section 4). Answered by exactly one {@code rendered} or {@code failed}. */
public final class RenderBody implements MessageBody {
    /** What to render. */
    public static final class Target {
        /** One of {@link Protocol#RENDER_TYPES}. */
        public final String render;
        public final String id;
        /** Variant key, or null. */
        public final String variant;
        /** The entry's {@code data}, exactly as the enumeration gave it (numbers read as doubles). Do not modify. */
        public final JsonObject data;

        public Target(String render, String id, String variant, JsonObject data) {
            if (render == null || id == null || data == null) {
                throw new NullPointerException("render, id and data are required");
            }
            this.render = render;
            this.id = id;
            this.variant = variant;
            this.data = data;
        }

        static Target read(Fields f) throws Fields.InvalidFieldException {
            return new Target(f.oneOf("render", Protocol.RENDER_TYPES),
                    f.matching("id", Protocol.GAME_ID, Integer.MAX_VALUE),
                    f.nullableMatching("variant", Protocol.VARIANT_KEY, Protocol.MAX_VARIANT_KEY_LENGTH),
                    f.anyObject("data"));
        }

        JsonObject toJson() {
            JsonObject json = new JsonObject();
            json.addProperty("render", render);
            json.addProperty("id", id);
            if (variant == null) {
                json.add("variant", JsonNull.INSTANCE);
            } else {
                json.addProperty("variant", variant);
            }
            json.add("data", data);
            return json;
        }
    }

    /** The image: final side, supersampling factor and margin. */
    public static final class Canvas {
        /** Side of the final image, {@link Protocol#MIN_CANVAS_SIZE} to {@link Protocol#MAX_CANVAS_SIZE}. */
        public final int size;
        /** 1, 2 or 4: the drawing target is {@code size × supersample}. */
        public final int supersample;
        /** Margin around the content in final pixels (block views and entities), 0 to MAX_CANVAS_SIZE / 4. */
        public final int padding;

        public Canvas(int size, int supersample, int padding) {
            this.size = size;
            this.supersample = supersample;
            this.padding = padding;
        }

        static Canvas read(Fields f) throws Fields.InvalidFieldException {
            return new Canvas((int) f.integer("size", Protocol.MIN_CANVAS_SIZE, Protocol.MAX_CANVAS_SIZE),
                    (int) f.numberOneOf("supersample", 1, 2, 4),
                    (int) f.integer("padding", 0, Protocol.MAX_CANVAS_SIZE / 4));
        }

        JsonObject toJson() {
            JsonObject json = new JsonObject();
            json.addProperty("size", size);
            json.addProperty("supersample", supersample);
            json.addProperty("padding", padding);
            return json;
        }
    }

    public final String job;
    public final Target target;
    public final Canvas canvas;
    /** One of {@link Protocol#CAMERA_PRESETS}. */
    public final String camera;
    /** One of {@link Protocol#LIGHTING_PRESETS}. */
    public final String lighting;
    /** One of {@link Protocol#GLINT_MODES}. */
    public final String glint;
    /** One of {@link Protocol#ALPHA_MODES}. */
    public final String alpha;
    /** Path relative to the session folder ({@link Protocol#SESSION_FILE}). */
    public final String out;
    /**
     * Fixed scale of a framed render in final pixels per block ({@code scale.pixelsPerBlock}, wave 04,
     * {@code entityScale: "shared"}), or null: the content is fitted to the image (the field is absent
     * or null in the message).
     */
    public final Double fixedPixelsPerBlock;

    /** {@code tick} is always 0 and {@code staging} always null in protocol version 1. */
    public RenderBody(String job, Target target, Canvas canvas, String camera, String lighting, String glint,
            String alpha, String out) {
        this(job, target, canvas, camera, lighting, glint, alpha, out, null);
    }

    /** {@code fixedPixelsPerBlock} null: fitted, and {@code scale} is not written. */
    public RenderBody(String job, Target target, Canvas canvas, String camera, String lighting, String glint,
            String alpha, String out, Double fixedPixelsPerBlock) {
        this.fixedPixelsPerBlock = fixedPixelsPerBlock;
        this.job = job;
        this.target = target;
        this.canvas = canvas;
        this.camera = camera;
        this.lighting = lighting;
        this.glint = glint;
        this.alpha = alpha;
        this.out = out;
    }

    static RenderBody read(Fields f) throws Fields.InvalidFieldException {
        String job = f.matching("job", Protocol.JOB_ID, Protocol.MAX_JOB_ID_LENGTH);
        Target target = Target.read(f.object("target"));
        Canvas canvas = Canvas.read(f.object("canvas"));
        String camera = f.oneOf("camera", Protocol.CAMERA_PRESETS);
        String lighting = f.oneOf("lighting", Protocol.LIGHTING_PRESETS);
        String glint = f.oneOf("glint", Protocol.GLINT_MODES);
        f.numberOneOf("tick", 0);
        f.isNull("staging");
        String alpha = f.oneOf("alpha", Protocol.ALPHA_MODES);
        String out = f.matching("out", Protocol.SESSION_FILE, Protocol.MAX_SESSION_FILE_LENGTH);
        Fields scale = f.optionalObject("scale");
        Double fixed = scale == null ? null : Double.valueOf(scale.positive("pixelsPerBlock"));
        return new RenderBody(job, target, canvas, camera, lighting, glint, alpha, out, fixed);
    }

    @Override
    public String type() {
        return "render";
    }

    @Override
    public JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("job", job);
        json.add("target", target.toJson());
        json.add("canvas", canvas.toJson());
        json.addProperty("camera", camera);
        json.addProperty("lighting", lighting);
        json.addProperty("glint", glint);
        json.addProperty("tick", 0);
        json.add("staging", JsonNull.INSTANCE);
        json.addProperty("alpha", alpha);
        json.addProperty("out", out);
        if (fixedPixelsPerBlock != null) {
            JsonObject scale = new JsonObject();
            scale.addProperty("pixelsPerBlock", fixedPixelsPerBlock);
            json.add("scale", scale);
        }
        return json;
    }
}
