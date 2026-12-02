package io.github.kyoonit.mas.adapter.fabric116;

import io.github.kyoonit.mas.bridge.StudioListener;
import io.github.kyoonit.mas.bridge.StudioReport;
import io.github.kyoonit.mas.bridge.StudioSettings;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.resources.language.LanguageInfo;
import net.minecraft.client.resources.language.LanguageManager;
import net.minecraft.commands.Commands;
import net.minecraft.core.Registry;
import net.minecraft.core.RegistryAccess;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.DataPackConfig;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.levelgen.FlatLevelSource;
import net.minecraft.world.level.levelgen.NoiseGeneratorSettings;
import net.minecraft.world.level.levelgen.StructureSettings;
import net.minecraft.world.level.levelgen.WorldGenSettings;
import net.minecraft.world.level.levelgen.flat.FlatLayerInfo;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorSettings;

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
                case OPENING:
                    open(mc);
                    break;
                case FREEZING:
                    if (!freeze.isDone()) {
                        return;
                    }
                    freeze.join();
                    frames = 0;
                    phase = Phase.SETTLING;
                    break;
                case SETTLING:
                    if (mc.screen != null) {
                        frames = 0;
                        return;
                    }
                    if (++frames < SETTLE_FRAMES) {
                        return;
                    }
                    phase = Phase.DONE;
                    listener.ready(report(mc));
                    break;
                default:
                    break;
            }
        } catch (Throwable failure) {
            fail("the studio world could not be prepared: " + failure);
        }
    }

    private void open(Minecraft mc) {
        final MinecraftServer server = mc.getSingleplayerServer();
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
        if (wanted == null || wanted.equals(languages.getSelected().getCode())) {
            return;
        }
        LanguageInfo info = languages.getLanguage(wanted);
        if (info != null) {
            mc.options.languageCode = wanted;
            languages.setSelected(info);
            mc.reloadResourcePacks();
        }
    }

    private void openWorld(Minecraft mc) {
        if (mc.getLevelSource().levelExists(world)) {
            created = false;
            // An unreadable world shows an error screen: the timeout then names that screen.
            mc.loadLevel(world);
            return;
        }
        created = true;
        LevelSettings levelSettings = new LevelSettings("MAS studio " + SharedConstants.getCurrentVersion().getName(),
                GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(), DataPackConfig.DEFAULT);
        RegistryAccess.RegistryHolder registries = RegistryAccess.builtin();
        // Blocking in 1.16.5 (as from the world creation screen): the world data is built here, then
        // the integrated server starts and the client loop runs until it is ready.
        mc.createLevel(world, levelSettings, registries, voidWorld(registries));
    }

    /**
     * The game's own "The Void" flat preset (PresetFlatWorldScreen): one layer of air, the void biome,
     * decoration on (the start platform), no structure; the nether and the end stay the default ones.
     */
    private static WorldGenSettings voidWorld(RegistryAccess registries) {
        final Registry<Biome> biomes = registries.registryOrThrow(Registry.BIOME_REGISTRY);
        Registry<DimensionType> dimensions = registries.registryOrThrow(Registry.DIMENSION_TYPE_REGISTRY);
        Registry<NoiseGeneratorSettings> noises = registries.registryOrThrow(Registry.NOISE_GENERATOR_SETTINGS_REGISTRY);
        StructureSettings structures = new StructureSettings(Optional.empty(), Collections.emptyMap());
        FlatLevelGeneratorSettings flat = new FlatLevelGeneratorSettings(structures, biomes);
        flat.setDecoration();
        flat.getLayersInfo().add(new FlatLayerInfo(1, Blocks.AIR));
        flat.setBiome(() -> biomes.getOrThrow(Biomes.THE_VOID));
        flat.updateLayers();
        FlatLevelSource generator = new FlatLevelSource(flat.withStructureSettings(structures));
        long seed = 0L;
        return new WorldGenSettings(seed, false, false, WorldGenSettings.withOverworld(dimensions,
                DimensionType.defaultDimensions(dimensions, biomes, noises, seed), generator));
    }

    /** Server thread. An opened world gets the same settings as a created one. */
    private void freezeWorld(MinecraftServer server) {
        server.setDifficulty(Difficulty.PEACEFUL, true);
        GameRules rules = server.getGameRules();
        rules.getRule(GameRules.RULE_DAYLIGHT).set(false, server);
        rules.getRule(GameRules.RULE_WEATHER_CYCLE).set(false, server);
        rules.getRule(GameRules.RULE_DOMOBSPAWNING).set(false, server);
        Commands commands = server.getCommands();
        // The random tick rule has no setter in 1.16.5: the game's own command sets it.
        commands.performCommand(server.createCommandSourceStack(), "gamerule randomTickSpeed 0");
        commands.performCommand(server.createCommandSourceStack(), "time set " + settings.frozenTime);
        commands.performCommand(server.createCommandSourceStack(), "weather clear");
    }

    private StudioReport report(Minecraft mc) {
        List<String> languages = new ArrayList<>();
        for (LanguageInfo info : mc.getLanguageManager().getLanguages()) {
            languages.add(info.getCode());
        }
        return new StudioReport(Registry.ITEM.keySet().size(), Registry.BLOCK.keySet().size(),
                Registry.ENTITY_TYPE.keySet().size(), languages, world, created);
    }
}
