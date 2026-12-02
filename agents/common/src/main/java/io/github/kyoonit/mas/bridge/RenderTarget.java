package io.github.kyoonit.mas.bridge;

import com.google.gson.JsonObject;
import io.github.kyoonit.mas.studio.Camera;

/** What to render, as received in {@code render.target} (AGENT_PROTOCOL.md, section 4). */
public final class RenderTarget {
    /** {@code inventory}, {@code blockstate} or {@code entity}. */
    public final String render;
    /** Namespaced identifier, for example {@code minecraft:potion}. */
    public final String id;
    /** Variant key, or null. */
    public final String variant;
    /** The entry's {@code data}, exactly as the enumeration gave it. Do not modify. */
    public final JsonObject data;
    /** {@code off} or {@code frozen} (enchantment glint). */
    public final String glint;
    /**
     * The camera of {@code render.camera}: always {@link Camera#DEFAULT} for {@code inventory} and
     * {@code blockstate} (agents/common refuses any other with {@code invalid_job}); for an
     * {@code entity}, the adapter orients the entity and the view by its angles (wave 04).
     */
    public final Camera camera;

    public RenderTarget(String render, String id, String variant, JsonObject data, String glint) {
        this(render, id, variant, data, glint, Camera.DEFAULT);
    }

    public RenderTarget(String render, String id, String variant, JsonObject data, String glint, Camera camera) {
        if (render == null || id == null || data == null || glint == null || camera == null) {
            throw new NullPointerException("render, id, data, glint and camera are required");
        }
        this.render = render;
        this.id = id;
        this.variant = variant;
        this.data = data;
        this.glint = glint;
        this.camera = camera;
    }
}
