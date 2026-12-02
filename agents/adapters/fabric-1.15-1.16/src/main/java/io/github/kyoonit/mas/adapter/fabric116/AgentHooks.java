package io.github.kyoonit.mas.adapter.fabric116;

import io.github.kyoonit.mas.session.AgentConfig;
import io.github.kyoonit.mas.session.AgentInfo;
import io.github.kyoonit.mas.session.MasAgent;
import java.util.concurrent.atomic.AtomicBoolean;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.Level;

/**
 * What the mixins call. Every method returns at once unless the engine activated the agent, so a
 * game started by hand is not touched.
 */
public final class AgentHooks {
    private static volatile boolean active;
    private static AgentConfig config;
    private static Fabric116Bridge bridge;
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

    /** True while a studio pass is being drawn (render thread only). */
    public static boolean studioDrawing() {
        return studioDrawing;
    }

    /** True while a studio pass that asks for no enchantment glint is being drawn (render thread only). */
    public static boolean glintSuppressed() {
        return glintSuppressed;
    }

    /**
     * The level the anger data of a neutral mob is read against. In Minecraft 1.16.5, the
     * {@code readAdditionalSaveData} of {@code Bee}, {@code IronGolem}, {@code PolarBear}, {@code Wolf},
     * {@code EnderMan} and {@code ZombifiedPiglin} casts the entity's level to {@code ServerLevel}
     * for {@code NeutralMob.readPersistentAngerSaveData}, so the game cannot load any data into such
     * an entity of the client level (the vanilla client never does). The studio creates its entities
     * in the client level and loads variant data into them: for those, the cast receives the
     * integrated server's level of the same dimension, which the anger data reads only to look up
     * an {@code AngryAt} entity (the catalog sets none). Anywhere else, and before the agent is
     * active, the entity's own level is returned unchanged.
     */
    public static Level angerLevel(Level level) {
        if (!active || !(level instanceof ClientLevel)) {
            return level;
        }
        MinecraftServer server = Minecraft.getInstance().getSingleplayerServer();
        ServerLevel serverLevel = server == null ? null : server.getLevel(level.dimension());
        return serverLevel == null ? level : serverLevel;
    }

    /** Set by the canvas around each studio pass. */
    public static void drawing(boolean drawing, boolean noGlint) {
        studioDrawing = drawing;
        glintSuppressed = drawing && noGlint;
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
            bridge = new Fabric116Bridge(AgentInfo.load());
            agent = MasAgent.start(config, bridge);
        } catch (RuntimeException failure) {
            startFailed = true;
            // No session exists yet, so there is nowhere to send a log message: plain stderr.
            System.err.println("[mas] agent could not start: " + failure);
            failure.printStackTrace();
        }
    }
}
