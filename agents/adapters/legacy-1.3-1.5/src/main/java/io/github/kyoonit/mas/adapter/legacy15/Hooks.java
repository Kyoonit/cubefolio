package io.github.kyoonit.mas.adapter.legacy15;

import io.github.kyoonit.mas.session.AgentConfig;
import io.github.kyoonit.mas.session.MasAgent;
import java.util.concurrent.ConcurrentLinkedQueue;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screen.menu.TitleScreen;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.world.ServerWorld;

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
     * Work for the integrated server's thread. Minecraft 1.5.2's server has no task queue (it came
     * with 1.8): {@code MinecraftServerMixin} runs these at the head of every server tick.
     */
    private static final ConcurrentLinkedQueue<Runnable> SERVER_TASKS = new ConcurrentLinkedQueue<Runnable>();
    /** Work for the game thread: 1.5.2's client has no task queue either ({@code executeTask}, 1.7). */
    private static final ConcurrentLinkedQueue<Runnable> GAME_TASKS = new ConcurrentLinkedQueue<Runnable>();
    /**
     * The studio's time of day, held on every server tick, or -1. 1.5.2 has no doDaylightCycle (1.6.1):
     * without it the day would go on, and the brightness some renderers read from the world (the
     * minecart's block, the falling block) would change during a session.
     */
    private static volatile long frozenTime = -1L;

    private Hooks() {
    }

    static void activate(AgentConfig sessionConfig) {
        bridge = new LegacyBridge();
        config = sessionConfig;
    }

    /** Queues work for the game thread; it runs at the head of the next client loop iteration. */
    static void onGameThread(Runnable task) {
        GAME_TASKS.add(task);
    }

    /** Called at the head of every client loop iteration, on the game thread. */
    public static void loop() {
        if (config == null) {
            return;
        }
        Runnable task;
        while ((task = GAME_TASKS.poll()) != null) {
            task.run();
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

    // ---- integrated server (server thread) -----------------------------------------------------

    /** Queues work for the integrated server's thread; it runs at the head of the next server tick. */
    static void onServerThread(Runnable task) {
        SERVER_TASKS.add(task);
    }

    /** Holds the server worlds at {@code time} from the next server tick on. */
    static void freezeTime(long time) {
        frozenTime = time;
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
        long time = frozenTime;
        MinecraftServer server = MinecraftServer.getInstance();
        if (time >= 0 && server != null && server.worlds != null) {
            // The tick then adds one: the time stays within one tick of the studio's.
            for (ServerWorld world : server.worlds) {
                if (world != null && Era.timeOfDay(world) != time) {
                    Era.setTimeOfDay(world, time);
                }
            }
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

    /** Whether the game pauses when its window loses the focus (1.3, no option yet): never in a session. */
    public static boolean pauseOnLostFocus() {
        return config == null;
    }

    /** No Christmas chest during a studio session. */
    public static boolean christmas(boolean gameValue) {
        return config != null ? false : gameValue;
    }
}
