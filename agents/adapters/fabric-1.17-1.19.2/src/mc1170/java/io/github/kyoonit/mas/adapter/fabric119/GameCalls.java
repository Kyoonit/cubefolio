package io.github.kyoonit.mas.adapter.fabric119;

import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.Random;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.Direction;
import net.minecraft.core.Registry;
import net.minecraft.core.RegistryAccess;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.TranslatableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.DataPackConfig;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.biome.Biomes;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.dimension.DimensionType;
import net.minecraft.world.level.levelgen.FlatLevelSource;
import net.minecraft.world.level.levelgen.NoiseGeneratorSettings;
import net.minecraft.world.level.levelgen.StructureSettings;
import net.minecraft.world.level.levelgen.WorldGenSettings;
import net.minecraft.world.level.levelgen.flat.FlatLayerInfo;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorSettings;

/**
 * The game calls that differ inside the family, for Minecraft 1.17 and 1.17.1 (source variant
 * {@code mc1170}, D-57): one class per variant, the same methods in each, the rest of the adapter
 * being shared ({@code src/main}). The creation of the studio world is the one of 1.16.2 to 1.16.5
 * (fabric-1.15-1.16, {@code mc1162}): biomes, dimension types and noise settings in the registries
 * of a {@code RegistryAccess.RegistryHolder}, structures in {@code StructureSettings}.
 */
public final class GameCalls {
    private GameCalls() {
    }

    /** Opens the existing studio world {@code world}. */
    public static void loadWorld(Minecraft mc, String world) {
        mc.loadLevel(world);
    }

    /**
     * Creates the studio world {@code world} and enters it, as the world creation screen does
     * ({@code CreateWorldScreen.openFresh} then {@code Minecraft.createLevel}; blocking: the world data
     * is built here, then the integrated server starts and the client loop runs until it is ready):
     * creative, peaceful, commands allowed, seed 0, no structures, no bonus chest, and the game's own
     * "The Void" flat preset as the overworld ({@code PresetFlatWorldScreen}: one layer of air, the
     * void biome, decoration on, which places the start platform, no stronghold, no structure, no
     * lakes); the nether and the end stay the default ones.
     */
    public static void createStudioWorld(Minecraft mc, String world) {
        LevelSettings levelSettings = new LevelSettings("MAS studio " + SharedConstants.getCurrentVersion().getName(),
                GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(), DataPackConfig.DEFAULT);
        RegistryAccess.RegistryHolder registries = RegistryAccess.builtin();
        Registry<Biome> biomes = registries.registryOrThrow(Registry.BIOME_REGISTRY);
        Registry<DimensionType> dimensions = registries.registryOrThrow(Registry.DIMENSION_TYPE_REGISTRY);
        Registry<NoiseGeneratorSettings> noises =
                registries.registryOrThrow(Registry.NOISE_GENERATOR_SETTINGS_REGISTRY);
        StructureSettings structures = new StructureSettings(Optional.empty(), Collections.emptyMap());
        FlatLevelGeneratorSettings flat = new FlatLevelGeneratorSettings(structures, biomes);
        flat.setDecoration();
        flat.getLayersInfo().add(new FlatLayerInfo(1, Blocks.AIR));
        flat.setBiome(() -> biomes.getOrThrow(Biomes.THE_VOID));
        flat.updateLayers();
        FlatLevelSource generator = new FlatLevelSource(flat.withStructureSettings(structures));
        long seed = 0L;
        WorldGenSettings settings = new WorldGenSettings(seed, false, false, WorldGenSettings.withOverworld(dimensions,
                DimensionType.defaultDimensions(dimensions, biomes, noises, seed), generator));
        mc.createLevel(world, levelSettings, registries, settings);
    }

    /** Runs one command as the server (server thread). */
    public static void command(MinecraftServer server, String command) {
        server.getCommands().performCommand(server.createCommandSourceStack(), command);
    }

    /** Every quad of {@code model} for {@code state} (null for an item), each side with the seed 42. */
    public static List<BakedQuad> quads(BakedModel model, BlockState state) {
        Random random = new Random();
        List<BakedQuad> quads = new ArrayList<>();
        for (Direction direction : Direction.values()) {
            random.setSeed(42L);
            quads.addAll(model.getQuads(state, direction, random));
        }
        random.setSeed(42L);
        quads.addAll(model.getQuads(state, null, random));
        return quads;
    }

    /** The translation key of {@code component}, or null when it is not a translated text. */
    public static String translationKey(Component component) {
        return component instanceof TranslatableComponent translatable ? translatable.getKey() : null;
    }

    /** A block state written as {@code BlockStateParser.serialize} writes it. */
    public static BlockState parseState(String text) throws CommandSyntaxException {
        return new BlockStateParser(new StringReader(text), false).parse(false).getState();
    }
}
