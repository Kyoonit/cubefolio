package io.github.kyoonit.mas.protocol;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Constants of MAP, the protocol between the engine and the capture agent (docs/AGENT_PROTOCOL.md).
 * They mirror packages/contracts/src/agentProtocol.ts.
 */
public final class Protocol {
    /** Protocol version spoken by this agent. */
    public static final int VERSION = 1;
    /** Every protocol version this agent can decode. */
    public static final List<Integer> SUPPORTED_VERSIONS = Collections.unmodifiableList(Arrays.asList(VERSION));
    /** Largest encoded message, in UTF-8 bytes, line feed excluded. */
    public static final int MAX_LINE_BYTES = 1024 * 1024;
    /** Longest message identifier, in UTF-16 code units ({@link String#length()}). */
    public static final int MAX_MESSAGE_ID_LENGTH = 128;
    /** Deepest nesting of objects and arrays in a line; the top-level object is depth 1. */
    public static final int MAX_NESTING_DEPTH = 64;
    /** Ticks in a Minecraft day: {@code frozenTime} is in [0, DAY_TICKS). */
    public static final int DAY_TICKS = 24000;

    /** Message types implemented so far, in the order of docs/AGENT_PROTOCOL.md. */
    public static final List<String> MESSAGE_TYPES = Collections.unmodifiableList(Arrays.asList("hello", "welcome",
            "ready", "heartbeat", "log", "error", "shutdown", "bye", "enumerate", "inventory", "render", "rendered",
            "failed", "cancel"));
    public static final List<String> GPU_BACKENDS = Collections.unmodifiableList(Arrays.asList("opengl", "vulkan"));
    public static final List<String> LOG_LEVELS = Collections.unmodifiableList(
            Arrays.asList("debug", "info", "warn", "error"));
    public static final List<String> AGENT_STATES = Collections.unmodifiableList(
            Arrays.asList("loading", "idle", "enumerating", "rendering", "stopping"));

    // ---- Enumeration and rendering (wave 03; AGENT_PROTOCOL.md, sections 4 and 5) ----

    /** Kinds of elements the game lists. */
    public static final List<String> ENTRY_KINDS = Collections.unmodifiableList(
            Arrays.asList("item", "block", "entity"));
    /** Types of render (RENDERING_GUIDE.md, section 2). */
    public static final List<String> RENDER_TYPES = Collections.unmodifiableList(
            Arrays.asList("inventory", "blockstate", "entity"));
    public static final List<String> ENTRY_TRAITS = Collections.unmodifiableList(
            Arrays.asList("plant", "damageable", "wearable", "operator"));
    public static final List<String> ENTITY_GROUPS = Collections.unmodifiableList(Arrays.asList("animal", "aquatic",
            "monster", "villager", "golem", "vehicle", "projectile", "decoration", "boss", "other"));
    /** Longest variant key, in characters. */
    public static final int MAX_VARIANT_KEY_LENGTH = 64;
    /** Most entries in one {@code inventory} message; each line also stays under {@link #MAX_LINE_BYTES}. */
    public static final int INVENTORY_CHUNK_MAX_ENTRIES = 500;
    public static final int MIN_CANVAS_SIZE = 16;
    public static final int MAX_CANVAS_SIZE = 2048;
    public static final List<String> GLINT_MODES = Collections.unmodifiableList(Arrays.asList("off", "frozen"));
    public static final List<String> ALPHA_MODES = Collections.unmodifiableList(Arrays.asList("matte", "direct"));
    /**
     * Camera presets (RENDERING_GUIDE.md, section 8): entity portraits take all four, icons and block
     * views {@code default} only. Angles: {@code io.github.kyoonit.mas.studio.Camera}.
     */
    public static final List<String> CAMERA_PRESETS = Collections.unmodifiableList(
            Arrays.asList("default", "front", "side", "back"));
    /** Tropical fish variants of an entity enumeration ({@code enumerate.entityVariants}). */
    public static final List<String> TROPICAL_FISH_MODES = Collections.unmodifiableList(
            Arrays.asList("named", "all", "none"));
    public static final List<String> LIGHTING_PRESETS = Collections.unmodifiableList(Arrays.asList("default"));
    /** Most jobs the engine sends without an answer (back-pressure). */
    public static final int MAX_OUTSTANDING_JOBS = 16;
    /** Longest job identifier. */
    public static final int MAX_JOB_ID_LENGTH = 64;
    /** Longest session file path ({@code render.out}, {@code rendered.file}). */
    public static final int MAX_SESSION_FILE_LENGTH = 512;
    /** Warnings the agents of this repository send; the schema accepts any snake_case code. */
    public static final List<String> RENDER_WARNINGS = Collections.unmodifiableList(
            Arrays.asList("touches_border", "missing_texture", "framing_retried"));
    public static final List<String> RENDER_FAILURE_CODES = Collections.unmodifiableList(Arrays.asList(
            "unknown_target", "unsupported", "empty_render", "clipped", "canvas_too_large", "game_error", "io_error",
            "invalid_job", "queue_full", "cancelled"));

    /** A namespaced identifier as the game writes it, for example {@code minecraft:potion}. */
    public static final Pattern GAME_ID = Pattern.compile("[a-z0-9_.-]+:[a-z0-9_./-]+");
    /** A variant key (ASSET_FORMAT.md, A.2), at most {@link #MAX_VARIANT_KEY_LENGTH} characters. */
    public static final Pattern VARIANT_KEY = Pattern.compile("[a-z0-9_.-]+");
    /** A job identifier, at most {@link #MAX_JOB_ID_LENGTH} characters. */
    public static final Pattern JOB_ID = Pattern.compile("[A-Za-z0-9_.-]+");
    /**
     * A file inside the session folder: lower-case segments separated by {@code /}, none starting with
     * a dot or an {@code @}, ending in {@code .png}; at most {@link #MAX_SESSION_FILE_LENGTH} characters.
     * {@code @} introduces the camera of a portrait ({@code zombie@front.png}, ASSET_FORMAT.md, A.2).
     */
    public static final Pattern SESSION_FILE = Pattern.compile(
            "[a-z0-9_-][a-z0-9_.@-]*(/[a-z0-9_-][a-z0-9_.@-]*)*\\.png");
    /** {@code sha256:} and 64 lower-case hexadecimal digits. */
    public static final Pattern PIXEL_HASH = Pattern.compile("sha256:[0-9a-f]{64}");
    /** Error and warning codes. */
    public static final Pattern SNAKE_CASE = Pattern.compile("[a-z][a-z0-9_]*");

    private Protocol() {
    }

    /** Whether {@code key} is a valid variant key. */
    public static boolean isVariantKey(String key) {
        return key != null && key.length() <= MAX_VARIANT_KEY_LENGTH && VARIANT_KEY.matcher(key).matches();
    }
}
