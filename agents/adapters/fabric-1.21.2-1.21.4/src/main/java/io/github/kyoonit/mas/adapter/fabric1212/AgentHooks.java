package io.github.kyoonit.mas.adapter.fabric1212;

import com.mojang.blaze3d.pipeline.RenderTarget;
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
    private static Fabric1212Bridge bridge;
    private static volatile MasAgent agent;
    private static boolean startFailed;
    private static final AtomicBoolean STOPPED = new AtomicBoolean();
    /** The canvas's target while a studio pass is drawn, null otherwise (render thread only). */
    private static RenderTarget studioTarget;
    private static boolean glintSuppressed;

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

    /** True while a studio pass is being drawn (render thread only). */
    public static boolean studioDrawing() {
        return studioTarget != null;
    }

    /**
     * The target a studio pass draws into, or null outside one (render thread only): MainTargetMixin
     * gives it as the game's main render target while the pass is drawn.
     */
    public static RenderTarget studioTarget() {
        return studioTarget;
    }

    /** True while a studio pass that asks for no enchantment glint is being drawn (render thread only). */
    public static boolean glintSuppressed() {
        return glintSuppressed;
    }

    /** Set by the canvas around each studio pass: its target while it draws, null after. */
    public static void drawing(RenderTarget target, boolean noGlint) {
        studioTarget = target;
        glintSuppressed = target != null && noGlint;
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
        if (startFailed || !mc.isGameLoadFinished() || mc.getOverlay() != null
                || !(mc.screen instanceof TitleScreen)) {
            return;
        }
        try {
            bridge = new Fabric1212Bridge(AgentInfo.load());
            agent = MasAgent.start(config, bridge);
        } catch (RuntimeException failure) {
            startFailed = true;
            // No session exists yet, so there is nowhere to send a log message: plain stderr.
            System.err.println("[mas] agent could not start: " + failure);
            failure.printStackTrace();
        }
    }
}
