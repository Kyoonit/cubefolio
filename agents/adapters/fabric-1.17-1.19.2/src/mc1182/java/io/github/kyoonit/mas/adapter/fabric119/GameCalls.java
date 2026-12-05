package io.github.kyoonit.mas.adapter.fabric119;

import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Random;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.Direction;
import net.minecraft.core.Holder;
import net.minecraft.core.HolderSet;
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
import net.minecraft.world.level.levelgen.WorldGenSettings;
import net.minecraft.world.level.levelgen.flat.FlatLayerInfo;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorSettings;
import net.minecraft.world.level.levelgen.structure.StructureSet;

/**
 * The game calls that differ inside the family, for Minecraft 1.18.2 (source variant {@code mc1182},
 * D-57): one class per variant, the same methods in each, the rest of the adapter being shared
 * ({@code src/main}). Against {@code mc1180}, only the creation of the studio world differs: 1.18.2
 * moved the structures of a flat world into structure sets ({@code HolderSet<StructureSet>}) and its
 * biome into a {@code Holder}, and the built-in registries into a frozen {@code RegistryAccess}.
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
     * void biome, decoration on, which places the start platform, no structure set, no lakes); the
     * nether and the end stay the default ones.
     */
    public static void createStudioWorld(Minecraft mc, String world) {
        LevelSettings levelSettings = new LevelSettings("MAS studio " + SharedConstants.getCurrentVersion().getName(),
                GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(), DataPackConfig.DEFAULT);
        RegistryAccess.Frozen registries = RegistryAccess.BUILTIN.get();
        Registry<Biome> biomes = registries.registryOrThrow(Registry.BIOME_REGISTRY);
        Registry<StructureSet> structureSets = registries.registryOrThrow(Registry.STRUCTURE_SET_REGISTRY);
        FlatLevelGeneratorSettings flat = new FlatLevelGeneratorSettings(
                Optional.of(HolderSet.direct(List.<Holder<StructureSet>>of())), biomes);
        flat.setDecoration();
        flat.getLayersInfo().add(new FlatLayerInfo(1, Blocks.AIR));
        flat.setBiome(biomes.getOrCreateHolder(Biomes.THE_VOID));
        flat.updateLayers();
        FlatLevelSource generator = new FlatLevelSource(structureSets, flat);
        long seed = 0L;
        WorldGenSettings settings = new WorldGenSettings(seed, false, false, WorldGenSettings.withOverworld(
                registries.registryOrThrow(Registry.DIMENSION_TYPE_REGISTRY),
                DimensionType.defaultDimensions(registries, seed), generator));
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
