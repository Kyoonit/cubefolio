package io.github.kyoonit.mas.adapter.fabric116;

import java.util.Collections;
import java.util.Optional;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.core.RegistryAccess;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.DataPackConfig;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.levelgen.FlatLevelSource;
import net.minecraft.world.level.levelgen.StructureSettings;
import net.minecraft.world.level.levelgen.WorldGenSettings;
import net.minecraft.world.level.levelgen.flat.FlatLayerInfo;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorSettings;

/**
 * The studio world of source variant {@code mc1160} (Minecraft 1.16 and 1.16.1, D-57). These versions
 * already create a world from a {@code RegistryAccess} and {@code WorldGenSettings}, but biomes are
 * plain objects ({@code Biomes.THE_VOID}), not entries of a registry, and the default dimensions need
 * only the seed (wave U5, found by compiling).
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
        mc.createLevel(world, levelSettings, RegistryAccess.builtin(), voidWorld());
    }

    /**
     * The game's own "The Void" flat preset (PresetFlatWorldScreen): one layer of air, the void biome,
     * decoration on (the start platform), no structure; the nether and the end stay the default ones.
     */
    private static WorldGenSettings voidWorld() {
        StructureSettings structures = new StructureSettings(Optional.empty(), Collections.emptyMap());
        FlatLevelGeneratorSettings flat = new FlatLevelGeneratorSettings(structures);
        flat.setDecoration();
        flat.getLayersInfo().add(new FlatLayerInfo(1, Blocks.AIR));
        flat.setBiome(Biomes.THE_VOID);
        flat.updateLayers();
        FlatLevelSource generator = new FlatLevelSource(flat.withStructureSettings(structures));
        long seed = 0L;
        return new WorldGenSettings(seed, false, false,
                WorldGenSettings.withOverworld(DimensionType.defaultDimensions(seed), generator));
    }
}
