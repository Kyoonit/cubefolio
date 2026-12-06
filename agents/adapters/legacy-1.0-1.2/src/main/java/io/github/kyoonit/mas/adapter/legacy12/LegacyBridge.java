package io.github.kyoonit.mas.adapter.legacy12;

import io.github.kyoonit.mas.adapter.legacy12.mixin.EntitiesAccessor;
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
import net.minecraft.client.CreativeInteractionManager;
import net.minecraft.client.Minecraft;
import net.minecraft.entity.mob.player.PlayerEntity;
import net.minecraft.item.Item;
import net.minecraft.world.World;
import net.minecraft.world.WorldData;
import org.lwjgl.opengl.GL11;

/**
 * {@link GameBridge} of Minecraft 1.0 to 1.2.5 (family legacy-1.0-1.2, wave U5B), ported from the
 * 1.5.2 agent: describe the game, enter the studio world on its own, stop on request, enumerate and
 * render items, block views and entity portraits through {@link LegacyRenderBackend}.
 *
 * <p>Before 1.3 the game has no integrated server: the world lives on the game thread, and there are
 * no commands. The studio's rules are therefore set by code on the game thread: peaceful (the
 * difficulty is a client option, forced to peaceful by the engine's options preset and read back by
 * the game on every tick), no mob spawning and the time held ({@link Hooks#worldTickStart},
 * {@link Hooks#worldTickEnd}), clear weather for a very long time (the world's own weather fields).
 *
 * <p>The studio is a small state machine driven by {@link #tick}, which runs on the game thread once
 * per client loop iteration; {@link #enterStudio} only records the request.
 */
final class LegacyBridge implements GameBridge {
    static final String FAMILY = "legacy-1.0-1.2";
    static final String AGENT_VERSION = "0.1.0";
    /** Must equal render_revision of gradle.properties. */
    static final long RENDER_REVISION = 0;
    static final String WORLD = "mas-studio-1.2";
    /** Creative, the game's numbering ({@code GameModes.CREATIVE}). */
    private static final int CREATIVE = 1;
    /** Ticks of clear weather and no thunder, as the later agents' {@code weather clear 1000000}. */
    private static final int CLEAR_WEATHER_TICKS = 1_000_000;
    private static final int SETTLE_FRAMES = 20;
    private static final long WORLD_TIMEOUT_MS = 120_000L;

    private enum Phase { IDLE, LOADING_WORLD, SETTLING, DONE }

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
    /**
     * Why the studio cannot be entered, found while the game started (before the agent exists, so
     * nothing could be reported then): the studio request then fails with it; null when nothing is wrong.
     */
    private String startFailure;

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
     * Game thread, while the game starts: the studio cannot be entered (an animated texture whose
     * frame cannot be fixed). Logged now, and the studio request fails with it ({@code studio_failed}).
     */
    void cannotEnterStudio(String reason) {
        startFailure = reason;
        log("error", reason);
    }

    /**
     * Game thread, once the client has closed its world (saved on the game thread itself: there is
     * no server thread before 1.3) on a close without a crash, after the bye: arms the exit guard
     * (COMP-01) with no world saver left to wait for.
     */
    void guardExit(MasAgent current) {
        ExitGuard.arm(current, null);
    }

    /** Reads what {@code hello} needs from the graphics context; game thread only. */
    void captureFacts() {
        String vendor = glString(GL11.GL_VENDOR);
        String renderer = glString(GL11.GL_RENDERER);
        long maxCanvas = Math.max(1, GL11.glGetInteger(GL11.GL_MAX_TEXTURE_SIZE));
        String loaderVersion = FabricLoader.getInstance().getModContainer("fabricloader")
                .map(c -> c.getMetadata().getVersion().getFriendlyString()).orElse("unknown");
        String loaderGame = FabricLoader.getInstance().getModContainer("minecraft")
                .map(c -> c.getMetadata().getVersion().getFriendlyString()).orElse("unknown");
        // Ornithe calls Mojang's 1.0 "1.0.0" (the same client jar); hello names the Mojang version.
        String gameVersion = "1.0.0".equals(loaderGame) ? "1.0" : loaderGame;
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
        // The game has no task queue: the stop runs at the head of the next client loop iteration.
        Hooks.onGameThread(new Runnable() {
            @Override
            public void run() {
                Minecraft mc = Game.mc();
                reportStudioWorld(mc.world);
                mc.stop();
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
            fail("studio_failed", "the studio could not be entered: " + failure + where(failure));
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
                if (startFailure != null) {
                    fail("studio_failed", "the studio could not be entered: " + startFailure);
                    return;
                }
                next(Phase.LOADING_WORLD);
                // Before 1.3 the world is made on the game thread, in this call.
                openStudioWorld(mc);
                return;
            }
            case LOADING_WORLD: {
                if (elapsed() > WORLD_TIMEOUT_MS) {
                    fail("studio_failed", "the studio world did not open within " + WORLD_TIMEOUT_MS / 1000 + " s");
                    return;
                }
                if (mc.world == null || mc.player == null || mc.screen != null) {
                    return;
                }
                applyRules(mc.world);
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

    /** The first frames of a failure, for the session log (the game prints no stack for it). */
    private static String where(Throwable failure) {
        StackTraceElement[] frames = failure.getStackTrace();
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < frames.length && i < 4; i++) {
            text.append(i == 0 ? " at " : " < ").append(frames[i]);
        }
        return text.toString();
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
        // The world screens give the client its interaction manager before they start a world: the
        // studio world is creative (the manager of a creative world, as SelectWorldScreen chooses it).
        mc.interactionManager = new CreativeInteractionManager(mc);
        if (mc.getWorldStorageSource().getData(WORLD) != null) {
            created = false;
            mc.startGame(WORLD, "MAS studio", null);
        } else {
            created = true;
            // Creative, seed 0, no structures; superflat from 1.1 on (Era).
            mc.startGame(WORLD, "MAS studio", Era.studioWorld(CREATIVE));
        }
        // Then the screen is closed, as the world screens do after startGame: the title screen stays
        // open otherwise (opening "no screen" without a world opens a new title screen).
        mc.openScreen(null);
    }

    /**
     * Settles the world, on the game thread that owns it before 1.3: the time of day held at the
     * studio's (some renderers read the world's brightness at the entity), no mob spawning, a clear
     * sky for a very long time. Peaceful comes from the options preset (the game copies the
     * difficulty option into the world on every tick). There are no game rules before 1.4.2.
     */
    private void applyRules(World world) {
        long time = settings.frozenTime;
        world.setTime(time);
        Hooks.studioRules(time);
        WorldData data = world.getData();
        data.setRaining(false);
        data.setRainTime(CLEAR_WEATHER_TICKS);
        data.setThundering(false);
        data.setThunderTime(CLEAR_WEATHER_TICKS);
        world.setRain(0.0F);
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
        long entities = EntitiesAccessor.mas$keyToType().size();
        return new StudioReport(items, blocks, entities, Era.languages(), WORLD, created);
    }
}
