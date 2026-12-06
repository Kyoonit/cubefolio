package io.github.kyoonit.mas.adapter.fabric116;

import java.util.Collections;
import java.util.Optional;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.core.Registry;
import net.minecraft.core.RegistryAccess;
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
 * The studio world of source variant {@code mc1162} (Minecraft 1.16.2 to 1.16.5, D-57), whose
 * biomes, dimension types and noise settings live in the registries of a {@code RegistryAccess}
 * since 1.16.2.
 */
final class StudioWorld {
    private StudioWorld() {
    }

    /** Opens the existing studio world {@code world}; an unreadable world shows an error screen. */
    static void open(Minecraft mc, String world) {
        mc.loadLevel(world);
    }

    /**
     * Creates the studio world {@code world} and enters it (blocking, as from the world creation
     * screen: the world data is built here, then the integrated server starts and the client loop runs
     * until it is ready): creative, peaceful, commands allowed, the game's "The Void" flat preset.
     */
    static void create(Minecraft mc, String world) {
        LevelSettings levelSettings = new LevelSettings("MAS studio " + SharedConstants.getCurrentVersion().getName(),
                GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(), DataPackConfig.DEFAULT);
        RegistryAccess.RegistryHolder registries = RegistryAccess.builtin();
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
}
