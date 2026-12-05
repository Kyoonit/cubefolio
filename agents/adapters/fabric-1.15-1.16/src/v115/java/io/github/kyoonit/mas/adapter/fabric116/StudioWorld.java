package io.github.kyoonit.mas.adapter.fabric116;

import com.google.common.collect.Maps;
import com.mojang.datafixers.types.JsonOps;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.LevelType;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.chunk.ChunkGeneratorType;
import net.minecraft.world.level.levelgen.flat.FlatLayerInfo;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorSettings;

/**
 * The studio world of Minecraft 1.15 to 1.15.2 (source folder {@code v115}, D-57). Before 1.16 a
 * world is created from a seed, a {@code LevelType} and the type's JSON options (no
 * {@code WorldGenSettings}, no {@code RegistryAccess}), and opened by {@code Minecraft.selectLevel}
 * (wave U5, found by compiling and reading the 1.15.2 world creation screens).
 */
final class StudioWorld {
    private StudioWorld() {
    }

    /** Opens the existing studio world {@code world}, as the world list does (no settings). */
    static void open(Minecraft mc, String world) {
        mc.selectLevel(world, studioName(), null);
    }

    /**
     * Creates the studio world {@code world} and enters it, as {@code CreateWorldScreen.onCreate} does
     * (blocking: the integrated server starts and the client loop runs until it is ready): creative,
     * no structures, not hardcore, commands allowed, a flat world with the game's "The Void" preset.
     * The difficulty is not part of a 1.15 world's settings: the studio sets it to peaceful once the
     * server runs, as it does for every opened world.
     */
    static void create(Minecraft mc, String world) {
        LevelSettings settings = new LevelSettings(0L, GameType.CREATIVE, false, false, LevelType.FLAT);
        settings.setLevelTypeOptions(voidWorld().toObject(JsonOps.INSTANCE).getValue());
        settings.enableSinglePlayerCommands();
        mc.selectLevel(world, studioName(), settings);
    }

    private static String studioName() {
        return "MAS studio " + SharedConstants.getCurrentVersion().getName();
    }

    /**
     * The game's own "The Void" flat preset ({@code PresetFlatWorldScreen.preset}): one layer of air,
     * the void biome, the {@code decoration} option (the start platform), no structure.
     */
    private static FlatLevelGeneratorSettings voidWorld() {
        FlatLevelGeneratorSettings flat = ChunkGeneratorType.FLAT.createSettings();
        flat.getLayersInfo().add(new FlatLayerInfo(1, Blocks.AIR));
        flat.setBiome(Biomes.THE_VOID);
        flat.updateLayers();
        flat.getStructuresOptions().put("decoration", Maps.<String, String>newHashMap());
        return flat;
    }
}
