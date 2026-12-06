package io.github.kyoonit.mas.adapter.fabric119;

import com.mojang.brigadier.exceptions.CommandSyntaxException;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.Direction;
import net.minecraft.core.Registry;
import net.minecraft.core.RegistryAccess;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.contents.TranslatableContents;
import net.minecraft.server.MinecraftServer;
import net.minecraft.util.RandomSource;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.DataPackConfig;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.FlatLevelSource;
import net.minecraft.world.level.levelgen.WorldGenSettings;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorPreset;
import net.minecraft.world.level.levelgen.flat.FlatLevelGeneratorPresets;
import net.minecraft.world.level.levelgen.presets.WorldPresets;

/**
 * The game calls that differ inside the family, for Minecraft 1.19 to 1.19.2 (source variant
 * {@code mc1190}, D-57): one class per variant, the same methods in each, the rest of the adapter
 * being shared ({@code src/main}). 1.19 opens and creates worlds through {@code WorldOpenFlows}, with
 * world presets and flat presets in registries, runs a command with {@code performPrefixedCommand},
 * gives models a {@code RandomSource}, keeps a text's translation in its {@code contents} and parses a
 * block state with {@code parseForBlock}.
 */
public final class GameCalls {
    private GameCalls() {
    }

    /** Opens the existing studio world {@code world}. */
    public static void loadWorld(Minecraft mc, String world) {
        mc.createWorldOpenFlows().loadLevel(new TitleScreen(), world);
    }

    /**
     * Creates the studio world {@code world} and enters it, as the world creation screen does
     * ({@code CreateWorldScreen.openFresh} then {@code WorldOpenFlows.createFreshLevel}; blocking: the
     * world data is built here, then the integrated server starts and the client loop runs until it is
     * ready): creative, peaceful, commands allowed, seed 0, no structures, no bonus chest, and the
     * game's own "The Void" flat preset as the overworld (one layer of air, the void biome, the start
     * platform); the nether and the end stay the default ones.
     */
    public static void createStudioWorld(Minecraft mc, String world) {
        LevelSettings levelSettings = new LevelSettings("MAS studio " + SharedConstants.getCurrentVersion().getName(),
                GameType.CREATIVE, false, Difficulty.PEACEFUL, true, new GameRules(), DataPackConfig.DEFAULT);
        RegistryAccess.Frozen registries = RegistryAccess.builtinCopy().freeze();
        WorldGenSettings normal = WorldPresets.createNormalWorldFromPreset(registries, 0L, false, false);
        FlatLevelGeneratorPreset preset = registries.registryOrThrow(Registry.FLAT_LEVEL_GENERATOR_PRESET_REGISTRY)
                .getHolderOrThrow(FlatLevelGeneratorPresets.THE_VOID).value();
        FlatLevelSource generator = new FlatLevelSource(registries.registryOrThrow(Registry.STRUCTURE_SET_REGISTRY),
                preset.settings());
        mc.createWorldOpenFlows().createFreshLevel(world, levelSettings, registries,
                WorldGenSettings.replaceOverworldGenerator(registries, normal, generator));
    }

    /** Runs one command as the server (server thread). */
    public static void command(MinecraftServer server, String command) {
        server.getCommands().performPrefixedCommand(server.createCommandSourceStack(), command);
    }

    /** Every quad of {@code model} for {@code state} (null for an item), each side with the seed 42. */
    public static List<BakedQuad> quads(BakedModel model, BlockState state) {
        RandomSource random = RandomSource.create();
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
        return component.getContents() instanceof TranslatableContents translatable ? translatable.getKey() : null;
    }

    /** A block state written as {@code BlockStateParser.serialize} writes it. */
    public static BlockState parseState(String text) throws CommandSyntaxException {
        return BlockStateParser.parseForBlock(Registry.BLOCK, text, false).blockState();
    }
}
