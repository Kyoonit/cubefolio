package io.github.kyoonit.mas.adapter.fabric1205;

import io.github.kyoonit.mas.bridge.StudioListener;
import io.github.kyoonit.mas.bridge.StudioReport;
import io.github.kyoonit.mas.bridge.StudioSettings;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.resources.language.LanguageManager;
import net.minecraft.core.RegistryAccess;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.levelgen.FlatLevelSource;
import net.minecraft.world.level.levelgen.WorldDimensions;
import net.minecraft.world.level.levelgen.WorldOptions;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorPreset;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorPresets;
import net.minecraft.world.level.levelgen.presets.WorldPresets;

/**
 * Enters the studio world (D-09) on the game thread: a flat void, creative, peaceful, with time,
 * weather, spawning and random ticks stopped. Driven by {@link AgentHooks#onLoop} once per client loop.
 */
final class StudioDriver {
    private static final long TIMEOUT_NANOS = 180_000_000_000L;
    private static final int SETTLE_FRAMES = 20;

    private enum Phase { IDLE, OPENING, FREEZING, SETTLING, DONE }

    private Phase phase = Phase.IDLE;
    private StudioSettings settings;
    private StudioListener listener;
    private String world;
    private boolean created;
    private long startedNanos;
    private int frames;
    private CompletableFuture<Void> freeze;

    /** Game thread. Starts the entry; the rest happens in {@link #tick}. */
    void begin(StudioSettings requested, StudioListener requestedListener) {
        if (phase != Phase.IDLE) {
            requestedListener.failed("studio_failed", "the studio was already entered or is being entered");
            return;
        }
        settings = requested;
        listener = requestedListener;
        startedNanos = System.nanoTime();
        try {
            Minecraft mc = Minecraft.getInstance();
            world = "mas-studio-" + SharedConstants.getCurrentVersion().getName();
            selectLanguage(mc);
            phase = Phase.OPENING;
            openWorld(mc);
        } catch (Throwable failure) {
            fail("cannot open the studio world: " + failure);
        }
    }

    /** Game thread, every client loop iteration. */
    void tick(Minecraft mc) {
        if (phase == Phase.IDLE || phase == Phase.DONE) {
            return;
        }
        try {
            if (System.nanoTime() - startedNanos > TIMEOUT_NANOS) {
                fail("the studio world did not become ready within " + TIMEOUT_NANOS / 1_000_000_000L + " s"
                        + (mc.screen != null ? " (screen shown: " + mc.screen.getClass().getName() + ")" : ""));
                return;
            }
            switch (phase) {
                case OPENING -> {
                    MinecraftServer server = mc.getSingleplayerServer();
                    if (mc.level == null || mc.player == null || server == null || mc.screen != null
                            || mc.getOverlay() != null) {
                        return;
                    }
                    freeze = new CompletableFuture<>();
                    server.execute(() -> {
                        try {
                            freezeWorld(server);
                            freeze.complete(null);
                        } catch (Throwable failure) {
                            freeze.completeExceptionally(failure);
                        }
                    });
                    phase = Phase.FREEZING;
                }
                case FREEZING -> {
                    if (!freeze.isDone()) {
                        return;
                    }
                    freeze.join();
                    frames = 0;
                    phase = Phase.SETTLING;
                }
                case SETTLING -> {
                    if (mc.screen != null) {
                        frames = 0;
                        return;
                    }
                    if (++frames < SETTLE_FRAMES) {
                        return;
                    }
                    // The report first: a failure while it is made is still reported (fail() ignores DONE).
                    StudioReport report = report(mc);
                    phase = Phase.DONE;
                    listener.ready(report);
                }
                default -> {
                }
            }
        } catch (Throwable failure) {
            fail("the studio world could not be prepared: " + failure);
        }
    }

    private void fail(String message) {
        if (phase == Phase.DONE) {
            return;
        }
        phase = Phase.DONE;
        listener.failed("studio_failed", message);
    }

    private void selectLanguage(Minecraft mc) {
        LanguageManager languages = mc.getLanguageManager();
        String wanted = settings.language;
        if (wanted != null && !wanted.equals(languages.getSelected()) && languages.getLanguages().containsKey(wanted)) {
            languages.setSelected(wanted);
            mc.reloadResourcePacks();
        }
    }

    private void openWorld(Minecraft mc) {
        if (mc.getLevelSource().levelExists(world)) {
            created = false;
            // The game runs the callback when it gives up opening the world (unreadable data refused,
            // newer world refused); a screen it shows instead is named by the timeout.
            mc.createWorldOpenFlows().openWorld(world, () -> fail("the studio world refused to open"));
            return;
        }
        created = true;
        LevelSettings levelSettings = new LevelSettings("MAS studio " + SharedConstants.getCurrentVersion().getName(),
                GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(),
                WorldDataConfiguration.DEFAULT);
        // Blocking: the world data is built here, then the server starts. The screen is the
        // one the game shows if its data packs fail to load (the timeout then names it).
        mc.createWorldOpenFlows().createFreshLevel(world, levelSettings, new WorldOptions(0L, false, false),
                StudioDriver::voidWorld, new TitleScreen());
    }

    private static WorldDimensions voidWorld(RegistryAccess registries) {
        FlatLevelGeneratorPreset preset = registries.registryOrThrow(Registries.FLAT_LEVEL_GENERATOR_PRESET)
                .getHolderOrThrow(FlatLevelGeneratorPresets.THE_VOID).value();
        FlatLevelSource generator = new FlatLevelSource(preset.settings());
        return WorldPresets.createNormalWorldDimensions(registries).replaceOverworldGenerator(registries, generator);
    }

    /** Server thread. An opened world gets the same settings as a created one. */
    private void freezeWorld(MinecraftServer server) {
        server.setDifficulty(Difficulty.PEACEFUL, true);
        GameRules rules = server.getGameRules();
        rules.getRule(GameRules.RULE_DAYLIGHT).set(false, server);
        rules.getRule(GameRules.RULE_WEATHER_CYCLE).set(false, server);
        rules.getRule(GameRules.RULE_DOMOBSPAWNING).set(false, server);
        rules.getRule(GameRules.RULE_RANDOMTICKING).set(0, server);
        var commands = server.getCommands();
        commands.performPrefixedCommand(server.createCommandSourceStack(), "time set " + settings.frozenTime);
        commands.performPrefixedCommand(server.createCommandSourceStack(), "weather clear");
    }

    private StudioReport report(Minecraft mc) {
        List<String> languages = new ArrayList<>(mc.getLanguageManager().getLanguages().keySet());
        return new StudioReport(BuiltInRegistries.ITEM.keySet().size(), BuiltInRegistries.BLOCK.keySet().size(),
                BuiltInRegistries.ENTITY_TYPE.keySet().size(), languages, world, created);
    }
}
