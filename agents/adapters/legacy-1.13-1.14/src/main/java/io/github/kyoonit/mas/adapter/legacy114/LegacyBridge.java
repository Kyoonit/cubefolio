package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.bridge.GameBridge;
import io.github.kyoonit.mas.bridge.GameDescription;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.StudioListener;
import io.github.kyoonit.mas.bridge.StudioReport;
import io.github.kyoonit.mas.bridge.StudioSettings;
import io.github.kyoonit.mas.protocol.HelloBody;
import io.github.kyoonit.mas.session.ExitGuard;
import io.github.kyoonit.mas.session.MasAgent;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.List;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.Minecraft;
import net.minecraft.client.resource.language.Language;
import net.minecraft.client.world.ClientWorld;
import net.minecraft.entity.Entity;
import net.minecraft.entity.living.player.PlayerEntity;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.world.GameMode;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.gen.WorldGeneratorType;
import org.lwjgl.opengl.GL11;

/**
 * {@link GameBridge} of Minecraft 1.13 to 1.14.4 (family legacy-1.13-1.14, wave U5, D-164): describe the
 * game, enter the studio world on its own, stop on request, enumerate and render items, block views
 * and entity portraits through {@link LegacyRenderBackend}. Ported from the 1.12.2 agent, with the
 * flattened registries of 1.13 and what the 1.14 API moved in the source variants (D-57).
 *
 * <p>The studio is a small state machine driven by {@link #tick}, which runs on the game thread once
 * per client loop iteration; {@link #enterStudio} only records the request.
 */
final class LegacyBridge implements GameBridge {
    static final String FAMILY = "legacy-1.13-1.14";
    static final String AGENT_VERSION = "0.5.0";
    /** Must equal render_revision of gradle.properties. */
    static final long RENDER_REVISION = 0;
    /** The studio world's folder; each version has its own (the game would convert an older world). */
    private final String world = "mas-studio-" + gameVersion();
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
                .map(c -> c.getMetadata().getVersion().getFriendlyString()).orElse("unknown");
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
        GameCalls.onGameThread(new Runnable() {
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
    private void reportStudioWorld(ClientWorld clientWorld) {
        if (clientWorld == null) {
            return;
        }
        int players = 0;
        int others = 0;
        for (Entity entity : GameCalls.worldEntities(clientWorld)) {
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
                // The report first: a failure while it is made is still reported (fail() ignores DONE).
                StudioReport report = report(mc);
                next(Phase.DONE);
                log("info", "studio world " + world + (created ? " created" : " opened"));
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
        if (mc.getWorldStorageSource().getData(world) != null) {
            created = false;
            mc.startGame(world, "MAS studio", null);
            return;
        }
        created = true;
        WorldSettings worldSettings = new WorldSettings(0L, GameMode.CREATIVE, false, false,
                WorldGeneratorType.FLAT);
        worldSettings.setGeneratorOptions(flatPreset());
        worldSettings.enableCommands();
        mc.startGame(world, "MAS studio", worldSettings);
    }

    /**
     * The superflat settings of 1.13 and 1.14, as the customize screen writes them
     * ({@code FlatChunkGeneratorSettings} to JSON): one bedrock layer, plains, no structures.
     */
    private static JsonObject flatPreset() {
        JsonObject layer = new JsonObject();
        layer.addProperty("block", "minecraft:bedrock");
        layer.addProperty("height", Integer.valueOf(1));
        JsonArray layers = new JsonArray();
        layers.add(layer);
        JsonObject preset = new JsonObject();
        preset.add("layers", layers);
        preset.addProperty("biome", "minecraft:plains");
        preset.add("structures", new JsonObject());
        return preset;
    }

    private static String gameVersion() {
        return FabricLoader.getInstance().getModContainer("minecraft")
                .map(c -> c.getMetadata().getVersion().getFriendlyString()).orElse("unknown");
    }

    /** Freezes the world on the server thread: peaceful, no day cycle, no spawning, no random tick, clear sky. */
    private void applyRules(final IntegratedServer server) {
        final long time = settings.frozenTime;
        rulesOutcome = null;
        GameCalls.onServerThread(server, new Runnable() {
            @Override
            public void run() {
                serverThread = Thread.currentThread();
                String problem = "";
                try {
                    GameCalls.setPeaceful(server);
                    // The clear weather is also given a long duration (seconds since 1.13).
                    String[] commands = {"gamerule doDaylightCycle false", "gamerule doMobSpawning false",
                            "gamerule doWeatherCycle false", "gamerule randomTickSpeed 0", "time set " + time,
                            "weather clear 1000000"};
                    // Through the command dispatcher itself: a command that fails throws (brigadier's
                    // syntax or command exception), whereas CommandManager.run reports it as 0, which
                    // is also what "gamerule <rule> false" returns on success since 1.13.
                    for (String command : commands) {
                        try {
                            server.getCommandHandler().getDispatcher().execute(command,
                                    server.createCommandSourceStack());
                        } catch (Exception failure) {
                            problem = "the command '" + command + "' did not succeed: " + failure;
                            break;
                        }
                    }
                } catch (Throwable failure) {
                    problem = "the studio rules failed: " + failure;
                }
                rulesOutcome = problem;
            }
        });
    }

    private StudioReport report(Minecraft mc) {
        long items = GameRegistries.itemCount();
        long blocks = GameRegistries.blockCount();
        long entities = GameRegistries.entityTypeCount();
        List<String> languages = new ArrayList<String>();
        for (Object language : mc.getLanguageManager().getLanguages()) {
            languages.add(((Language) language).getCode());
        }
        return new StudioReport(items, blocks, entities, languages, world, created);
    }
}
