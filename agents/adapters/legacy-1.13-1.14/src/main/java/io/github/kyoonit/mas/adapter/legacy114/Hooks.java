package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.session.AgentConfig;
import io.github.kyoonit.mas.session.MasAgent;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screen.menu.TitleScreen;
import net.minecraft.entity.Entity;
import net.minecraft.util.Utils;
import net.minecraft.util.math.Vec3d;

/**
 * Public entry points for the mixins. All state is static and null until {@link #activate}, so an
 * adapter launched without session properties does nothing in any hook and changes nothing in the
 * game.
 */
public final class Hooks {
    private static volatile AgentConfig config;
    private static LegacyBridge bridge;
    private static volatile MasAgent agent;
    private static boolean started;
    private static boolean renderFrameFailed;
    /** Whether a studio pass is being drawn (render thread). */
    private static boolean drawing;
    /** Glint mode of the studio render being drawn ({@code off} or {@code frozen}), null otherwise. */
    private static String drawGlint;
    /** Whether the studio is drawing an entity portrait: the game's entity render call (render thread). */
    private static boolean portrait;

    private Hooks() {
    }

    static void activate(AgentConfig sessionConfig) {
        bridge = new LegacyBridge();
        config = sessionConfig;
    }

    /** Called at the head of every client loop iteration, on the game thread. */
    public static void loop() {
        if (config == null) {
            return;
        }
        Minecraft mc = Minecraft.getInstance();
        if (!started) {
            // The title screen means the window and the graphics context exist and the game is loaded.
            if (!(mc.screen instanceof TitleScreen)) {
                return;
            }
            started = true;
            bridge.captureFacts(); // OpenGL calls belong to the game thread
            MasAgent running = MasAgent.start(config, bridge);
            bridge.attach(running);
            agent = running;
            return;
        }
        bridge.tick(mc);
    }

    /** Called once per frame on the render thread, before the game draws its frame. */
    public static void renderFrame() {
        MasAgent current = agent;
        if (current == null) {
            return;
        }
        try {
            current.renderFrame();
        } catch (Throwable failure) {
            // renderFrame never throws by contract; if it does, say it once and keep the game running.
            if (!renderFrameFailed) {
                renderFrameFailed = true;
                current.log("error", "the job scheduler failed on the render thread: " + failure);
            }
        }
    }

    /** Called when the client begins to close, by any path (window, menu, engine request, crash). */
    public static void clientStopping(boolean crashed) {
        MasAgent current = agent;
        if (current == null) {
            return;
        }
        String reason = crashed ? "client_crashed" : bridge.shutdownRequested() ? "shutdown_requested" : "window_closed";
        current.clientStopping(reason);
        if (!crashed) {
            // The bye is written and flushed: the game may close in peace, or the guard ends it (COMP-01).
            bridge.guardExit(current);
        }
    }

    // ---- reproducibility (render thread) ------------------------------------------------------

    static void beginDraw(String glint) {
        drawing = true;
        drawGlint = glint == null ? "off" : glint;
    }

    static void endDraw() {
        drawing = false;
        drawGlint = null;
    }

    /** Around the game's entity render call of a portrait only; ended in a {@code finally}. */
    static void beginPortrait() {
        portrait = true;
    }

    static void endPortrait() {
        portrait = false;
    }

    /**
     * Whether {@code GlStateManager.disableRescaleNormal} is refused: while a portrait is drawn, a
     * renderer that turns normal rescaling off inside the pass (the chest drawn in a minecart, a mob
     * drawn in a spawner minecart) would leave what the pass draws after it with the normals the
     * canvas's scale shrinks, lit darker than in the world (D-197). The studio turns it off itself
     * once the portrait is drawn.
     */
    public static boolean keepRescaleNormal() {
        return portrait;
    }

    /** Whether the studio is drawing a pass (the mixins then fix what would depend on the world or the time). */
    public static boolean studioDrawing() {
        return drawing;
    }

    /** Whether the item renderer draws the glint: never in a render with {@code glint: off}. */
    public static boolean glint(boolean gameValue) {
        return drawing && "off".equals(drawGlint) ? false : gameValue;
    }

    /** The glint's clock: 0 during a studio render, so that a frozen glint is the same every time. */
    public static long glintTime() {
        return drawing ? 0L : Utils.getTimeMillis();
    }

    /**
     * World time the banner renderer waves the cloth with: 0 in a studio render, so that a banner is
     * drawn the same way every time; the game's own value otherwise.
     */
    public static long bannerTime(long gameValue) {
        return drawing ? 0L : gameValue;
    }

    /**
     * The eyes of a viewer standing straight ahead of {@code entity} at its own eye height, one block
     * away along its horizontal view (the guardian's eye, D-163).
     */
    public static Vec3d viewerAhead(Entity entity) {
        Vec3d eyes = entity.getEyePosition(0.0F);
        Vec3d look = entity.getRotationVector(0.0F);
        return new Vec3d(eyes.x + look.x, eyes.y, eyes.z + look.z);
    }

    /** Animated textures stay on frame 0 for a whole studio session. */
    public static boolean freezeAnimations() {
        return config != null;
    }

    /** No Christmas chest during a studio session. */
    public static boolean christmas(boolean gameValue) {
        return config != null ? false : gameValue;
    }
}
