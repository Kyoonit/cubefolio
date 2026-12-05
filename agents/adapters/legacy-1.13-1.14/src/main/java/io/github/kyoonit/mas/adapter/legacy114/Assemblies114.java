package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.catalog.Assembly;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.minecraft.block.BedBlock;
import net.minecraft.block.Block;
import net.minecraft.block.BushBlock;
import net.minecraft.block.ChestBlock;
import net.minecraft.block.CocoaBlock;
import net.minecraft.block.DoorBlock;
import net.minecraft.block.NetherWartBlock;
import net.minecraft.block.PistonBaseBlock;
import net.minecraft.block.StemBlock;
import net.minecraft.block.WheatBlock;
import net.minecraft.block.state.BlockState;
import net.minecraft.util.math.Direction;

/**
 * The assemblies of {@code catalog/assemblies.json} for Minecraft 1.13 and 1.14 (the flattened
 * blocks: the catalog's properties are the game's own, as in {@code fabric-1.15-1.16}).
 * Predicates: {@code door} ({@code DoorBlock}), {@code bed} ({@code BedBlock}), {@code tall_plant}
 * (the two-block plants, Feather's {@code BushBlock}: sunflower, lilac, rose bush, peony, tall grass,
 * large fern, tall seagrass), {@code double_chest} ({@code ChestBlock}: chest and trapped chest),
 * {@code extended_piston} ({@code PistonBaseBlock}), {@code crop} (crops with an age: wheat, carrots,
 * potatoes, beetroots, the stems, nether wart, cocoa, and the sweet berry bush of 1.14), {@code lit}
 * (every block with a {@code lit} property). The second block of a bed, a double chest and an
 * extended piston stands where the game's geometry puts it.
 */
final class Assemblies114 {
    private static final Set<String> KNOWN_PREDICATES = new HashSet<String>(Arrays.asList("door", "bed",
            "tall_plant", "double_chest", "extended_piston", "crop", "lit"));

    /** One variant of an assembly for one block: its key (null when the assembly has none) and state. */
    static final class Choice {
        final String key;
        final Map<String, String> state;

        Choice(String key, Map<String, String> state) {
            this.key = key;
            this.state = state;
        }
    }

    /** One block of a resolved assembly, at its offset in blocks (x east, y up, z south). */
    static final class Part {
        final BlockState state;
        final int dx;
        final int dy;
        final int dz;

        Part(BlockState state, int dx, int dy, int dz) {
            this.state = state;
            this.dx = dx;
            this.dy = dy;
            this.dz = dz;
        }
    }

    private final List<Assembly> assemblies;
    private final Set<String> unknownPredicates = new LinkedHashSet<String>();
    private final Set<String> warnings = new LinkedHashSet<String>();

    Assemblies114(List<Assembly> assemblies) {
        this.assemblies = assemblies;
        for (Assembly assembly : assemblies) {
            if (!KNOWN_PREDICATES.contains(assembly.match)) {
                unknownPredicates.add(assembly.name + " (" + assembly.match + ")");
            }
        }
    }

    /** Assemblies whose predicate this adapter does not implement: they match no block. */
    Set<String> unknownPredicates() {
        return unknownPredicates;
    }

    /** Differences between the catalog's offsets and the game's geometry met so far (the game's wins). */
    Set<String> warnings() {
        return warnings;
    }

    /** The first assembly whose predicate matches the block, or null. */
    Assembly match(Block block) {
        for (Assembly assembly : assemblies) {
            if (matches(assembly.match, block)) {
                return assembly;
            }
        }
        return null;
    }

    static boolean matches(String predicate, Block block) {
        if ("door".equals(predicate)) {
            return block instanceof DoorBlock;
        } else if ("bed".equals(predicate)) {
            return block instanceof BedBlock;
        } else if ("tall_plant".equals(predicate)) {
            return block instanceof BushBlock;
        } else if ("double_chest".equals(predicate)) {
            return block instanceof ChestBlock;
        } else if ("extended_piston".equals(predicate)) {
            return block instanceof PistonBaseBlock;
        } else if ("crop".equals(predicate)) {
            return isCrop(block);
        } else if ("lit".equals(predicate)) {
            return BlockStates114.property(block.defaultState(), "lit") != null;
        }
        return false;
    }

    /** Crops with growth stages (catalog predicate {@code crop}). */
    static boolean isCrop(Block block) {
        return block instanceof WheatBlock || block instanceof StemBlock || block instanceof NetherWartBlock
                || block instanceof CocoaBlock || GameCalls.isVariantCrop(block);
    }

    /** The variants of {@code assembly} for {@code block}, in the order of the catalog or of the property. */
    List<Choice> choices(Assembly assembly, Block block) {
        List<Choice> choices = new ArrayList<Choice>();
        if (!assembly.variants.isEmpty()) {
            for (Assembly.Variant variant : assembly.variants) {
                choices.add(new Choice(variant.key, variant.state));
            }
            return choices;
        }
        if (assembly.variantsFrom != null) {
            String name = assembly.variantsFrom.property;
            if (BlockStates114.property(block.defaultState(), name) == null) {
                throw new IllegalStateException("assembly " + assembly.name + ": " + BlockStates114.id(block)
                        + " has no property " + name);
            }
            for (String value : BlockStates114.valueNames(BlockStates114.property(block.defaultState(), name))) {
                choices.add(new Choice(assembly.variantsFrom.keyFor(value), Collections.singletonMap(name, value)));
            }
            return choices;
        }
        choices.add(new Choice(null, Collections.<String, String>emptyMap()));
        return choices;
    }

    /**
     * The block states drawn for one variant, the first being the block itself at the origin.
     *
     * @throws IllegalStateException when the catalog names a property or value the block does not have
     */
    List<Part> parts(Assembly assembly, Block block, Choice choice) {
        try {
            return build(assembly, block, choice);
        } catch (IllegalArgumentException failure) {
            throw new IllegalStateException("assembly " + assembly.name + " of " + BlockStates114.id(block) + ": "
                    + failure.getMessage(), failure);
        }
    }

    private List<Part> build(Assembly assembly, Block block, Choice choice) {
        List<Part> parts = new ArrayList<Part>();
        boolean variantApplied = choice.state.isEmpty();
        BlockState origin = null;
        for (int i = 0; i < assembly.parts.size(); i++) {
            Assembly.Part part = assembly.parts.get(i);
            BlockState base = block.defaultState();
            if ("extended_piston".equals(assembly.match) && i > 0) {
                // The second block of an extended piston is the piston head, not the piston.
                base = BlockStates114.block("minecraft:piston_head").defaultState();
                base = BlockStates114.with(base, "facing", BlockStates114.value(origin, "facing"));
                base = BlockStates114.with(base, "type",
                        "minecraft:sticky_piston".equals(BlockStates114.id(block)) ? "sticky" : "normal");
            }
            BlockState state = BlockStates114.withProperties(base, part.state, true);
            BlockState varied = BlockStates114.withProperties(state, choice.state, false);
            variantApplied |= hasAny(state, choice.state);
            if (i == 0) {
                origin = varied;
            }
            int[] offset = offset(assembly, i, part, origin);
            parts.add(new Part(varied, offset[0], offset[1], offset[2]));
        }
        if (!variantApplied) {
            throw new IllegalArgumentException("no part has the properties " + choice.state.keySet());
        }
        return parts;
    }

    private static boolean hasAny(BlockState state, Map<String, String> values) {
        for (String name : values.keySet()) {
            if (BlockStates114.property(state, name) != null) {
                return true;
            }
        }
        return false;
    }

    /** The offset of part {@code index}: the game's geometry when it defines it, else the catalog's. */
    private int[] offset(Assembly assembly, int index, Assembly.Part part, BlockState origin) {
        int[] catalog = {part.dx, part.dy, part.dz};
        if (index != 1) {
            return catalog;
        }
        int[] game = null;
        if ("bed".equals(assembly.match)) {
            // The head of a bed is one block from its foot towards its facing (BedBlock).
            game = step(BlockStates114.value(origin, "facing"));
        } else if ("double_chest".equals(assembly.match)) {
            Direction towards = ChestBlock.getConnectedDirection(origin);
            game = new int[] {towards.getOffsetX(), towards.getOffsetY(), towards.getOffsetZ()};
        } else if ("extended_piston".equals(assembly.match)) {
            game = step(BlockStates114.value(origin, "facing"));
        }
        if (game == null) {
            return catalog;
        }
        if (!Arrays.equals(game, catalog)) {
            warnings.add("assembly " + assembly.name + ": the catalog offset " + Arrays.toString(catalog)
                    + " differs from the game's " + Arrays.toString(game) + " for "
                    + BlockStates114.serialize(origin) + "; the game's is used");
        }
        return game;
    }

    /** One block towards a direction named as the game names it ({@code north}…), or null. */
    private static int[] step(String direction) {
        if ("north".equals(direction)) {
            return new int[] {0, 0, -1};
        } else if ("south".equals(direction)) {
            return new int[] {0, 0, 1};
        } else if ("west".equals(direction)) {
            return new int[] {-1, 0, 0};
        } else if ("east".equals(direction)) {
            return new int[] {1, 0, 0};
        } else if ("up".equals(direction)) {
            return new int[] {0, 1, 0};
        } else if ("down".equals(direction)) {
            return new int[] {0, -1, 0};
        }
        return null;
    }
}
