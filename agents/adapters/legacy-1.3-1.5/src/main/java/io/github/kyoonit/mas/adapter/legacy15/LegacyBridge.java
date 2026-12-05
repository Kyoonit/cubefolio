package io.github.kyoonit.mas.adapter.legacy15;

import io.github.kyoonit.mas.bridge.GameBridge;
import io.github.kyoonit.mas.bridge.GameDescription;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.StudioListener;
import io.github.kyoonit.mas.bridge.StudioReport;
import io.github.kyoonit.mas.bridge.StudioSettings;
import io.github.kyoonit.mas.protocol.HelloBody;
import io.github.kyoonit.mas.session.ExitGuard;
import io.github.kyoonit.mas.session.MasAgent;
import java.util.ArrayList;
import java.util.List;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.block.Block;
import net.minecraft.client.Minecraft;
import io.github.kyoonit.mas.adapter.legacy15.mixin.EntitiesAccessor;
import net.minecraft.entity.mob.player.PlayerEntity;
import net.minecraft.item.Item;
import net.minecraft.locale.Language;
import net.minecraft.server.entity.mob.player.ServerPlayerEntity;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.world.World;
import org.lwjgl.opengl.GL11;

/**
 * {@link GameBridge} of Minecraft 1.5.2 (family legacy-1.3-1.5, wave U5B), ported from the 1.7.10 agent:
 * describe the game, enter the studio world on its own, stop on request, enumerate and render items,
 * block views and entity portraits through {@link LegacyRenderBackend}.
 *
 * <p>The studio is a small state machine driven by {@link #tick}, which runs on the game thread once
 * per client loop iteration; {@link #enterStudio} only records the request.
 */
final class LegacyBridge implements GameBridge {
    static final String FAMILY = "legacy-1.3-1.5";
    static final String AGENT_VERSION = "0.1.0";
    /** Must equal render_revision of gradle.properties. */
    static final long RENDER_REVISION = 0;
    static final String WORLD = "mas-studio-1.5";
    private static final int SETTLE_FRAMES = 20;
    private static final long WORLD_TIMEOUT_MS = 120_000L;
    private static final long RULES_TIMEOUT_MS = 20_000L;

    private enum Phase { IDLE, LOADING_WORLD, RULES, SETTLING, DONE }

    private volatile GameDescription description;
    private volatile MasAgent agent;
    private volatile String shutdownReason;

    // Requested from the agent thread, consumed on the game thread.
    private volatile StudioSettings requestedSettings;
    private volatile StudioListener requestedListener;

    // Game thread only.
    private Phase phase = Phase.IDLE;
    private StudioSettings settings;
    private StudioListener listener;
    private boolean created;
    private long phaseStartMs;
    private int settleFrames;
    /** Written by the server thread when the rules are applied: null while pending, "" on success. */
    private volatile String rulesOutcome;
    /** The integrated server's thread, seen when the rules run on it; it saves the world on close. */
    private volatile Thread serverThread;

    /** Render backend, or null when it could not be made (then nothing is declared renderable). */
    private LegacyRenderBackend backend;
    /** Messages written before the agent exists, sent once it is attached. */
    private final List<String[]> earlyLogs = new ArrayList<String[]>();

    void attach(MasAgent started) {
        agent = started;
        synchronized (earlyLogs) {
            for (String[] entry : earlyLogs) {
                started.log(entry[0], entry[1]);
            }
            earlyLogs.clear();
        }
    }

    boolean shutdownRequested() {
        return shutdownReason != null;
    }

    /**
     * Game thread, as the client begins to close without a crash, after the bye: arms the exit guard
     * (COMP-01). With a world open whose server thread was never seen (the studio was still
     * opening), the guard cannot know when that world is saved: the exit stays the game's.
     */
    void guardExit(MasAgent current) {
        Thread saver = serverThread;
        if (saver == null && Minecraft.getInstance().getServer() != null) {
            return;
        }
        ExitGuard.arm(current, saver);
    }

    /** Reads what {@code hello} needs from the graphics context; game thread only. */
    void captureFacts() {
        String vendor = glString(GL11.GL_VENDOR);
        String renderer = glString(GL11.GL_RENDERER);
        long maxCanvas = Math.max(1, GL11.glGetInteger(GL11.GL_MAX_TEXTURE_SIZE));
        String loaderVersion = FabricLoader.getInstance().getModContainer("fabricloader")
                .map(c -> c.getMetadata().getVersion().getFriendlyString()).orElse("unknown");
        String gameVersion = FabricLoader.getInstance().getModContainer("minecraft")
                .map(c -> c.getMetadata().getVersion().getFriendlyString()).orElse("1.5.2");
        try {
            backend = new LegacyRenderBackend(new LegacyEnumerator.Log() {
                @Override
                public void log(String level, String message) {
                    LegacyBridge.this.log(level, message);
                }
            });
        } catch (RuntimeException | LinkageError failure) {
            backend = null;
            log("error", "the render backend could not be made, nothing will be rendered: " + failure);
        }
        // Declared from what this jar really does: inventory icons, block views and their variants
        // and entity portraits when the backend exists; the window stays visible; no
        // direct-alpha path (two passes, black and white, D-08).
        boolean renders = backend != null;
        HelloBody.Capabilities capabilities = new HelloBody.Capabilities(renders, renders, renders, renders, false,
                false, renders ? backend.maxCanvas() : maxCanvas);
        description = new GameDescription(new HelloBody.Agent(FAMILY, AGENT_VERSION, RENDER_REVISION),
                new HelloBody.Game(gameVersion, "ornithe " + loaderVersion, System.getProperty("java.version")),
                new HelloBody.Gpu("opengl", vendor, renderer), capabilities);
    }

    private static String glString(int name) {
        String value = GL11.glGetString(name);
        return value == null ? "" : value;
    }

    @Override
    public GameDescription describe() {
        GameDescription ready = description;
        if (ready == null) {
            throw new IllegalStateException("describe() called before the graphics context was read");
        }
        return ready;
    }

    @Override
    public RenderBackend renderBackend() {
        return backend;
    }

    @Override
    public void enterStudio(StudioSettings studioSettings, StudioListener studioListener) {
        requestedSettings = studioSettings;
        requestedListener = studioListener;
    }

    @Override
    public void shutdown(String reason) {
        shutdownReason = reason == null || reason.isEmpty() ? "shutdown_requested" : reason;
        // Minecraft.stop() ends the client loop; the game then closes the world and the window itself.
        // 1.5.2 has no executeTask: the stop runs at the head of the next client loop iteration.
        Hooks.onGameThread(new Runnable() {
            @Override
            public void run() {
                reportStudioWorld(Minecraft.getInstance().world);
                Minecraft.getInstance().stop();
            }
        });
    }

    /**
     * Says, in the session journal, what the studio world holds when the session ends: entities drawn
     * for a portrait are never added to it (wave 04, 6.3), so only the camera player is expected.
     */
    private void reportStudioWorld(World world) {
        if (world == null) {
            return;
        }
        int players = 0;
        int others = world.globalEntities.size();
        for (Object entity : world.entities) {
            if (entity instanceof PlayerEntity) {
                players++;
            } else {
                others++;
            }
        }
        log(others == 0 ? "info" : "warn", "studio world at shutdown: " + others + " entities besides " + players
                + " player(s)");
    }

    // ---- game thread --------------------------------------------------------------------------

    void tick(Minecraft mc) {
        try {
            step(mc);
        } catch (Throwable failure) {
            fail("studio_failed", "the studio could not be entered: " + failure);
        }
    }

    private void step(Minecraft mc) {
        switch (phase) {
            case IDLE: {
                StudioListener pending = requestedListener;
                if (pending == null) {
                    return;
                }
                listener = pending;
                settings = requestedSettings;
                requestedListener = null;
                openStudioWorld(mc);
                next(Phase.LOADING_WORLD);
                return;
            }
            case LOADING_WORLD: {
                if (elapsed() > WORLD_TIMEOUT_MS) {
                    fail("studio_failed", "the studio world did not open within " + WORLD_TIMEOUT_MS / 1000 + " s");
                    return;
                }
                IntegratedServer server = mc.getServer();
                if (mc.world == null || mc.player == null || server == null || mc.screen != null) {
                    return;
                }
                applyRules(server);
                next(Phase.RULES);
                return;
            }
            case RULES: {
                String outcome = rulesOutcome;
                if (outcome == null) {
                    if (elapsed() > RULES_TIMEOUT_MS) {
                        fail("studio_failed", "the studio rules were not applied within " + RULES_TIMEOUT_MS / 1000
                                + " s");
                    }
                    return;
                }
                if (!outcome.isEmpty()) {
                    fail("studio_failed", outcome);
                    return;
                }
                settleFrames = 0;
                next(Phase.SETTLING);
                return;
            }
            case SETTLING: {
                if (mc.screen != null) {
                    settleFrames = 0;
                    return;
                }
                if (++settleFrames < SETTLE_FRAMES) {
                    return;
                }
                // Before 1.5 the animated textures are drawn by code into the atlases: their frame
                // for the session is fixed now that the world they read is open (D-115).
                Era.fixAnimations(mc);
                // The report first: a failure while it is made is still reported (fail() ignores DONE).
                StudioReport report = report(mc);
                next(Phase.DONE);
                log("info", "studio world " + WORLD + (created ? " created" : " opened"));
                listener.ready(report);
                return;
            }
            default:
        }
    }

    private void next(Phase target) {
        phase = target;
        phaseStartMs = System.currentTimeMillis();
    }

    private long elapsed() {
        return System.currentTimeMillis() - phaseStartMs;
    }

    private void fail(String code, String message) {
        if (phase == Phase.DONE) {
            return;
        }
        phase = Phase.DONE;
        log("error", message);
        StudioListener target = listener;
        if (target != null) {
            target.failed(code, message);
        }
    }

    private void log(String level, String message) {
        MasAgent current = agent;
        if (current != null) {
            current.log(level, message);
            return;
        }
        synchronized (earlyLogs) {
            current = agent;
            if (current == null) {
                earlyLogs.add(new String[] {level, message});
                return;
            }
        }
        current.log(level, message);
    }

    private void openStudioWorld(Minecraft mc) {
        if (mc.getWorldStorageSource().getData(WORLD) != null) {
            created = false;
            mc.startGame(WORLD, "MAS studio", null);
            return;
        }
        created = true;
        mc.startGame(WORLD, "MAS studio", Era.studioWorld());
    }

    /**
     * Settles the world on the server thread: peaceful, no spawning, clear sky, the studio's time. The
     * game rules doDaylightCycle (1.6.1) and randomTickSpeed (1.8) do not exist in 1.5.2: the time of
     * day is held by {@link Hooks#freezeTime} on every server tick instead (some renderers read the
     * world's brightness at the entity), and random ticks happen in the studio world, which holds only
     * its bedrock floor (a render never places a block in it). 1.5.2's server has no task queue: the
     * rules run at the head of a server tick ({@link Hooks#onServerThread}).
     */
    private void applyRules(final IntegratedServer server) {
        final long time = settings.frozenTime;
        rulesOutcome = null;
        Hooks.onServerThread(new Runnable() {
            @Override
            public void run() {
                serverThread = Thread.currentThread();
                String problem;
                try {
                    holdPlayers(server);
                    problem = Era.applyRules(server, time);
                } catch (Throwable failure) {
                    problem = "the studio rules failed: " + failure;
                }
                if (problem.isEmpty()) {
                    Hooks.freezeTime(time);
                }
                rulesOutcome = problem;
            }
        });
    }

    /**
     * Holds the player on the studio world's floor, flying (the world is creative): before 1.5 the
     * spawn and the saved position put the feet inside the floor (1.4's {@code getSurfaceHeight} never
     * looks at y = 0, the only layer of the studio's superflat), and every reload of the save lowers
     * them further, until the player falls out of the world and the death screen holds the studio (seen
     * in 1.4.7: y 0.62, -2.07, -6.14, then -288). The renders use only the player's x and z
     * (EntityStudio15): y and flying change no image. Server thread.
     */
    private static void holdPlayers(IntegratedServer server) {
        for (Object entry : server.getPlayerManager().players) {
            ServerPlayerEntity player = (ServerPlayerEntity) entry;
            player.abilities.flying = true;
            player.syncAbilities();
            int floor = player.world.getHeight((int) Math.floor(player.x), (int) Math.floor(player.z));
            player.networkHandler.teleport(player.x, Math.max(floor, 1), player.z, player.yaw, player.pitch);
        }
    }

    private StudioReport report(Minecraft mc) {
        long items = 0;
        for (Item item : Item.BY_ID) {
            if (item != null) {
                items++;
            }
        }
        long blocks = 0;
        for (Block block : Block.BY_ID) {
            if (block != null) {
                blocks++;
            }
        }
        long entities = EntitiesAccessor.mas$keyToId().size();
        List<String> languages = new ArrayList<String>();
        for (Object code : Language.getInstance().getLanguages().keySet()) {
            languages.add((String) code);
        }
        return new StudioReport(items, blocks, entities, languages, WORLD, created);
    }
}
