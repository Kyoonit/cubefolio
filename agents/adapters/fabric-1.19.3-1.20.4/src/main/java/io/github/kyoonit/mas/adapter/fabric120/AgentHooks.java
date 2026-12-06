package io.github.kyoonit.mas.adapter.fabric120;

import io.github.kyoonit.mas.session.AgentConfig;
import io.github.kyoonit.mas.session.AgentInfo;
import io.github.kyoonit.mas.session.MasAgent;
import java.util.concurrent.atomic.AtomicBoolean;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;

/**
 * What the mixins call. Every method returns at once unless the engine activated the agent, so a
 * game started by hand is not touched.
 */
public final class AgentHooks {
    private static volatile boolean active;
    private static AgentConfig config;
    private static Fabric120Bridge bridge;
    private static volatile MasAgent agent;
    private static boolean startFailed;
    private static final AtomicBoolean STOPPED = new AtomicBoolean();

    private AgentHooks() {
    }

    static void activate(AgentConfig sessionConfig) {
        config = sessionConfig;
        active = true;
    }

    /** True once the engine activated the agent for this game (set before the client starts). */
    public static boolean isActive() {
        return active;
    }

    private static boolean studioDrawing;
    private static boolean glintSuppressed;
    private static boolean glintClockStopped;

    /** True while a studio pass is being drawn (render thread only). */
    public static boolean studioDrawing() {
        return studioDrawing;
    }

    /** True while a studio pass that asks for no enchantment glint is being drawn (render thread only). */
    public static boolean glintSuppressed() {
        return glintSuppressed;
    }

    /**
     * True while a studio pass that draws the enchantment glint at instant 0 is being drawn (render
     * thread only): the glint's clock reads 0 ({@code GlintClockMixin}).
     */
    public static boolean glintClockStopped() {
        return glintClockStopped;
    }

    /** Set by the canvas around each studio pass. */
    public static void drawing(boolean drawing, boolean noGlint, boolean glintFrozen) {
        studioDrawing = drawing;
        glintSuppressed = drawing && noGlint;
        glintClockStopped = drawing && glintFrozen;
    }

    /** Head of every client loop iteration, on the game thread. */
    public static void onLoop(Minecraft mc) {
        if (!active) {
            return;
        }
        if (agent == null) {
            startWhenTitleScreenIsReached(mc);
            return;
        }
        bridge.studio().tick(mc);
    }

    /**
     * Once per frame on the render thread, where off-screen drawing is allowed: the job scheduler of
     * the common agent takes its turn ({@link MasAgent#renderFrame()} never throws).
     */
    public static void onRenderFrame() {
        MasAgent running = agent;
        if (!active || running == null || STOPPED.get()) {
            return;
        }
        running.renderFrame();
    }

    /** A message for the engine's log (stderr only before the session exists). */
    public static void log(String level, String message) {
        MasAgent running = agent;
        if (running != null) {
            running.log(level, message);
        } else {
            System.err.println("[mas] " + level + ": " + message);
        }
    }

    /** The client is closing: window closed, quit requested by the game or by the engine. */
    public static void onStopping() {
        stopping(bridge != null && bridge.shutdownRequested() ? "shutdown_requested" : "window_closed");
    }

    /** Last hook of the client, reached on a crash too, when {@link #onStopping()} did not run. */
    public static void onClosing() {
        stopping("client_closed");
    }

    private static void stopping(String reason) {
        if (!active || agent == null || !STOPPED.compareAndSet(false, true)) {
            return;
        }
        try {
            agent.clientStopping(reason);
        } catch (RuntimeException failure) {
            agent.log("warn", "could not say bye: " + failure);
        }
    }

    private static void startWhenTitleScreenIsReached(Minecraft mc) {
        if (startFailed || mc.getOverlay() != null
                || !(mc.screen instanceof TitleScreen)) {
            return;
        }
        try {
            bridge = new Fabric120Bridge(AgentInfo.load());
            agent = MasAgent.start(config, bridge);
        } catch (RuntimeException failure) {
            startFailed = true;
            // No session exists yet, so there is nowhere to send a log message: plain stderr.
            System.err.println("[mas] agent could not start: " + failure);
            failure.printStackTrace();
        }
    }
}
