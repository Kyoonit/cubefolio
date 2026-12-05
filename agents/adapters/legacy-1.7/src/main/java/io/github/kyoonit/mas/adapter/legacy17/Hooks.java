package io.github.kyoonit.mas.adapter.legacy17;

import io.github.kyoonit.mas.session.AgentConfig;
import io.github.kyoonit.mas.session.MasAgent;
import java.util.concurrent.ConcurrentLinkedQueue;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screen.menu.TitleScreen;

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
    /** Glint mode of the studio render being drawn ({@code off} or {@code frozen}), null otherwise. */
    private static String drawGlint;
    /**
     * Work for the integrated server's thread. Minecraft 1.7.10's server has no task queue (it came
     * with 1.8): {@code MinecraftServerMixin} runs these at the head of every server tick.
     */
    private static final ConcurrentLinkedQueue<Runnable> SERVER_TASKS = new ConcurrentLinkedQueue<Runnable>();
    /**
     * Work for the game thread. {@code Minecraft.executeTask} only exists from 1.7.6 on, so the agent
     * keeps its own queue for every 1.7 version: {@link #loop} runs these at the head of each iteration.
     */
    private static final ConcurrentLinkedQueue<Runnable> CLIENT_TASKS = new ConcurrentLinkedQueue<Runnable>();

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
        Runnable task;
        while ((task = CLIENT_TASKS.poll()) != null) {
            task.run();
        }
        bridge.tick(mc);
    }

    /** Queues work for the game thread; it runs at the head of the next client loop iteration. */
    static void onClientThread(Runnable task) {
        CLIENT_TASKS.add(task);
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

    // ---- integrated server (server thread) -----------------------------------------------------

    /** Queues work for the integrated server's thread; it runs at the head of the next server tick. */
    static void onServerThread(Runnable task) {
        SERVER_TASKS.add(task);
    }

    /** Called at the head of every server tick, on the server thread. */
    public static void serverTick() {
        if (config == null) {
            return;
        }
        Runnable task;
        while ((task = SERVER_TASKS.poll()) != null) {
            task.run();
        }
    }

    // ---- reproducibility (render thread) ------------------------------------------------------

    static void beginDraw(String glint) {
        drawGlint = glint;
    }

    static void endDraw() {
        drawGlint = null;
    }

    /** Whether the item renderer draws the glint: never in a render with {@code glint: off}. */
    public static boolean glint(boolean gameValue) {
        return "off".equals(drawGlint) ? false : gameValue;
    }

    /** The glint's clock: 0 during a studio render, so that a frozen glint is the same every time. */
    public static long glintTime() {
        return drawGlint != null ? 0L : Minecraft.getTime();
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
