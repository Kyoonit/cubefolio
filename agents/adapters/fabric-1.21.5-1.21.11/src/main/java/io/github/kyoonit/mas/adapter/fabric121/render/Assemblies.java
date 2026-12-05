package io.github.kyoonit.mas.adapter.fabric121.render;

import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.catalog.Assembly;
import io.github.kyoonit.mas.catalog.AssemblyCatalog;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import net.minecraft.core.Direction;
import net.minecraft.world.level.block.BedBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.ChestBlock;
import net.minecraft.world.level.block.DoorBlock;
import net.minecraft.world.level.block.DoublePlantBlock;
import net.minecraft.world.level.block.PitcherCropBlock;
import net.minecraft.world.level.block.piston.PistonBaseBlock;
import net.minecraft.world.level.block.piston.PistonHeadBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.DoubleBlockHalf;
import net.minecraft.world.level.block.state.properties.PistonType;
import net.minecraft.world.level.block.state.properties.Property;

/**
 * The assemblies of {@code catalog/assemblies.json} with the classes of Minecraft 1.21.5 to 1.21.11:
 * which block each predicate takes, which variants it has, and the block states drawn for one variant.
 *
 * <ul>
 * <li>{@code door}: {@link DoorBlock}. {@code bed}: {@link BedBlock}.
 * {@code tall_plant}: {@link DoublePlantBlock} except the pitcher crop, which has growth stages.
 * {@code double_chest}: {@link ChestBlock} (chest, trapped chest, copper chests from 1.21.9; not the ender
 * chest). {@code extended_piston}: {@link PistonBaseBlock}, its second part being the
 * {@code piston_head} block (type {@code sticky} for the sticky piston, same facing). {@code crop}:
 * crops, stems, nether wart, cocoa, sweet berry bush, pitcher crop (two blocks tall from stage 3, as
 * the game places it). {@code lit}: any block with the {@code lit} property.</li>
 * <li>Offsets: the catalog's, in the orientation of the default state. For the bed, the double
 * chest and the piston, the game's own geometry gives the second block (bed head towards facing,
 * right half of the chest on the clockwise side, head in front of the piston); when it disagrees
 * with the catalog, the game wins and a warning is logged once.</li>
 * </ul>
 */
final class Assemblies {
    /** One variant of an assembly for one block: its key (null when the assembly has none) and state. */
    record Choice(String key, Map<String, String> state) {
    }

    private final List<Assembly> assemblies;
    private final Consumer<String> warn;
    private final Set<String> warned = new HashSet<>();

    Assemblies(AssemblyCatalog catalog, Consumer<String> warn) {
        this.assemblies = catalog.assemblies();
        this.warn = warn;
    }

    /** The first assembly whose predicate takes {@code block}, or null. */
    Assembly match(Block block) throws RenderFailure {
        for (Assembly assembly : assemblies) {
            if (matches(assembly.match, block)) {
                return assembly;
            }
        }
        return null;
    }

    Assembly named(String name) throws RenderFailure {
        for (Assembly assembly : assemblies) {
            if (assembly.name.equals(name)) {
                return assembly;
            }
        }
        throw new RenderFailure("unknown_target", "no assembly \"" + name + "\" in the catalog of this agent");
    }

    private static boolean matches(String predicate, Block block) throws RenderFailure {
        switch (predicate) {
            case "door":
                return block instanceof DoorBlock;
            case "bed":
                return block instanceof BedBlock;
            case "tall_plant":
                return block instanceof DoublePlantBlock && !(block instanceof PitcherCropBlock);
            case "double_chest":
                return block instanceof ChestBlock;
            case "extended_piston":
                return block instanceof PistonBaseBlock;
            case "crop":
                return GameFacts.isCrop(block);
            case "lit":
                return block.defaultBlockState().hasProperty(BlockStateProperties.LIT);
            default:
                throw new RenderFailure("game_error", "the assembly predicate \"" + predicate
                        + "\" is not implemented by the fabric-1.21.5-1.21.11 agent");
        }
    }

    /** The variants of {@code assembly} for {@code block}, in the order of the catalog or of the property. */
    List<Choice> choices(Assembly assembly, Block block) throws RenderFailure {
        if (!assembly.variants.isEmpty()) {
            List<Choice> choices = new ArrayList<>();
            for (Assembly.Variant variant : assembly.variants) {
                choices.add(new Choice(variant.key, variant.state));
            }
            return choices;
        }
        if (assembly.variantsFrom != null) {
            Property<?> property = block.getStateDefinition().getProperty(assembly.variantsFrom.property);
            if (property == null) {
                throw new RenderFailure("game_error", "assembly " + assembly.name + ": "
                        + GameFacts.blockId(block) + " has no property " + assembly.variantsFrom.property);
            }
            List<Choice> choices = new ArrayList<>();
            for (String value : valueNames(property)) {
                String key;
                try {
                    key = assembly.variantsFrom.keyFor(value);
                } catch (IllegalArgumentException failure) {
                    throw new RenderFailure("game_error", "assembly " + assembly.name + ": " + failure.getMessage());
                }
                choices.add(new Choice(key, Collections.singletonMap(property.getName(), value)));
            }
            return choices;
        }
        return Collections.singletonList(new Choice(null, Collections.emptyMap()));
    }

    /** The variant of that key ({@code null} for an assembly without variants). */
    Choice choice(Assembly assembly, Block block, String key) throws RenderFailure {
        for (Choice choice : choices(assembly, block)) {
            if (key == null ? choice.key() == null : key.equals(choice.key())) {
                return choice;
            }
        }
        throw new RenderFailure("unknown_target", "assembly " + assembly.name + " of " + GameFacts.blockId(block)
                + " has no variant " + key);
    }

    /** The block states drawn for one variant, the first being the block itself at the origin. */
    List<BlockScene.Part> parts(Assembly assembly, Block block, Choice choice) throws RenderFailure {
        try {
            return build(assembly, block, choice);
        } catch (IllegalArgumentException failure) {
            throw new RenderFailure("game_error", "assembly " + assembly.name + " of " + GameFacts.blockId(block)
                    + ": " + failure.getMessage());
        }
    }

    private List<BlockScene.Part> build(Assembly assembly, Block block, Choice choice) {
        List<BlockScene.Part> parts = new ArrayList<>();
        boolean variantApplied = choice.state().isEmpty();
        BlockState origin = null;
        for (int i = 0; i < assembly.parts.size(); i++) {
            Assembly.Part part = assembly.parts.get(i);
            BlockState base = block.defaultBlockState();
            if ("extended_piston".equals(assembly.match) && i > 0) {
                // The second block of an extended piston is the piston head, not the piston.
                base = Blocks.PISTON_HEAD.defaultBlockState()
                        .setValue(PistonHeadBlock.FACING, origin.getValue(PistonBaseBlock.FACING))
                        .setValue(PistonHeadBlock.TYPE, block == Blocks.STICKY_PISTON ? PistonType.STICKY : PistonType.DEFAULT);
            }
            BlockState state = GameFacts.withProperties(base, part.state, true);
            BlockState varied = GameFacts.withProperties(state, choice.state(), false);
            variantApplied |= hasAny(state.getBlock(), choice.state());
            if (i == 0) {
                origin = varied;
            }
            int[] offset = offset(assembly, i, part, origin);
            parts.add(new BlockScene.Part(varied, offset[0], offset[1], offset[2]));
        }
        if (!variantApplied) {
            throw new IllegalArgumentException("no part has the properties " + choice.state().keySet());
        }
        if ("crop".equals(assembly.match) && block instanceof PitcherCropBlock
                && origin.getValue(PitcherCropBlock.AGE) >= 3) {
            // From stage 3 the game grows the pitcher crop into a second block above (PitcherCropBlock).
            parts.add(new BlockScene.Part(origin.setValue(PitcherCropBlock.HALF, DoubleBlockHalf.UPPER), 0, 1, 0));
        }
        return parts;
    }

    private static boolean hasAny(Block block, Map<String, String> values) {
        for (String name : values.keySet()) {
            if (GameFacts.hasProperty(block, name)) {
                return true;
            }
        }
        return false;
    }

    /** The offset of part {@code index}: the game's geometry when it defines it, else the catalog's. */
    private int[] offset(Assembly assembly, int index, Assembly.Part part, BlockState origin) {
        int[] catalog = {part.dx, part.dy, part.dz};
        if (index == 0) {
            return catalog;
        }
        Direction towards = null;
        if ("bed".equals(assembly.match)) {
            towards = BedBlock.getConnectedDirection(origin);
        } else if ("double_chest".equals(assembly.match)) {
            towards = ChestBlock.getConnectedDirection(origin);
        } else if ("extended_piston".equals(assembly.match)) {
            towards = origin.getValue(PistonBaseBlock.FACING);
        }
        if (towards == null || index > 1) {
            return catalog;
        }
        int[] game = {towards.getStepX(), towards.getStepY(), towards.getStepZ()};
        if (!Arrays.equals(game, catalog) && warned.add(assembly.name)) {
            warn.accept("assembly " + assembly.name + ": the catalog offset " + Arrays.toString(catalog)
                    + " differs from the game's " + Arrays.toString(game) + " for " + GameFacts.blockId(origin.getBlock())
                    + "; the game's is used");
        }
        return game;
    }

    /** The names of a property's values, in the game's order. */
    private static <T extends Comparable<T>> List<String> valueNames(Property<T> property) {
        List<String> names = new ArrayList<>();
        for (T value : property.getPossibleValues()) {
            names.add(property.getName(value));
        }
        return names;
    }
}
