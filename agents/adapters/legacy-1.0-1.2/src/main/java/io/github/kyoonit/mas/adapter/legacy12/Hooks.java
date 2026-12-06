package io.github.kyoonit.mas.adapter.legacy12;

import io.github.kyoonit.mas.session.AgentConfig;
import io.github.kyoonit.mas.session.MasAgent;
import java.util.Random;
import java.util.concurrent.ConcurrentLinkedQueue;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screen.menu.TitleScreen;
import net.minecraft.client.render.texture.DynamicTexture;
import net.minecraft.world.World;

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
    /** Work for the game thread: the client has no task queue before 1.7 ({@code executeTask}). */
    private static final ConcurrentLinkedQueue<Runnable> GAME_TASKS = new ConcurrentLinkedQueue<Runnable>();
    /**
     * The studio's time of day, held after every world tick, or -1. There is no doDaylightCycle
     * before 1.6.1: without it the day would go on, and the brightness some renderers read from the
     * world (the minecart's block, the falling block, the painting) would change during a session.
     */
    private static volatile long frozenTime = -1L;
    /** The procedural textures' random source while {@link AnimatedTextures} computes their frames. */
    private static Random textureRandom;
    /** Set while the enumerator makes the game's creative inventory list (no achievement for it). */
    private static boolean listingCreative;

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
        Minecraft mc = Game.mc();
        if (!started) {
            // The title screen means the window and the graphics context exist and the game is loaded.
            if (!(mc.screen instanceof TitleScreen)) {
                return;
            }
            started = true;
            // Every animated texture on its fixed frame before anything is drawn for the studio; a
            // texture whose frame cannot be fixed makes the studio request fail (studio_failed).
            try {
                AnimatedTextures.freeze(mc);
            } catch (RuntimeException failure) {
                bridge.cannotEnterStudio("the animated textures could not be fixed: " + failure);
            }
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
    }

    /** Called once the closing client has saved and closed its world, on the game thread. */
    public static void worldClosed(boolean crashed) {
        MasAgent current = agent;
        if (current == null || crashed) {
            return;
        }
        // The bye is written and flushed, the world saved: the game may close in peace, or the guard
        // ends it (COMP-01).
        bridge.guardExit(current);
    }

    // ---- the studio world (game thread: before 1.3 the world is ticked by the client) -----------

    /** From now on the world holds {@code time} and spawns no mob. */
    static void studioRules(long time) {
        frozenTime = time;
    }

    /** Called at the head of every world tick: no mob spawning in the studio (the later doMobSpawning). */
    public static void worldTickStart(World world) {
        if (config != null && frozenTime >= 0) {
            world.setAllowedMobSpawns(false, false);
        }
    }

    /** Called at the end of every world tick, which has just added one to the time: held at the studio's. */
    public static void worldTickEnd(World world) {
        long time = frozenTime;
        if (config != null && time >= 0 && world.getTime() != time) {
            world.setTime(time);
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
        return drawGlint != null ? 0L : System.currentTimeMillis();
    }

    /** Animated textures stay on their fixed frame for a whole studio session. */
    public static boolean freezeAnimations() {
        return config != null;
    }

    /**
     * A dynamic texture's tick, called by the game's texture manager before it uploads the texture's
     * pixels: during a session only the compass and the clock tick (their angle is held by
     * {@link #compassAngle} and {@link #clockAngle}), every other texture keeps the frame
     * {@link AnimatedTextures} gave it.
     */
    public static void tickDynamicTexture(DynamicTexture texture) {
        if (config == null || AnimatedTextures.ticksDuringSession(texture)) {
            texture.tick();
        }
    }

    /** The random numbers of a procedural texture: the game's, unless the agent is computing its frame. */
    public static double textureRandom() {
        Random random = textureRandom;
        return random != null ? random.nextDouble() : Math.random();
    }

    static void useTextureRandom(Random random) {
        textureRandom = random;
    }

    /**
     * The compass needle's angle: during a session always π, the needle the game draws for a
     * compass at rest (D-115, as the 1.5.2 and 1.8 agents).
     */
    public static double compassAngle(double gameValue) {
        return config != null ? Math.PI : gameValue;
    }

    /** The clock dial's angle: during a session always 0, noon, the studio's time (D-115). */
    public static double clockAngle(double gameValue) {
        return config != null ? 0.0 : gameValue;
    }

    /** Whether the game pauses when its window loses the focus: never during a session. */
    public static boolean pauseOnLostFocus() {
        return config == null;
    }

    static void listingCreative(boolean listing) {
        listingCreative = listing;
    }

    /** Whether opening the creative inventory counts for the "Taking Inventory" achievement. */
    public static boolean countCreativeOpening() {
        return !listingCreative;
    }
}
