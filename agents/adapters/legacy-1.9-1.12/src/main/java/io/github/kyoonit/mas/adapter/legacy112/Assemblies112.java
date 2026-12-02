package io.github.kyoonit.mas.adapter.legacy112;

import io.github.kyoonit.mas.catalog.Assembly;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.minecraft.block.BedBlock;
import net.minecraft.block.Block;
import net.minecraft.block.ChestBlock;
import net.minecraft.block.CocoaBlock;
import net.minecraft.block.DoorBlock;
import net.minecraft.block.DoublePlantBlock;
import net.minecraft.block.NetherWartBlock;
import net.minecraft.block.PistonBaseBlock;
import net.minecraft.block.StemBlock;
import net.minecraft.block.WheatBlock;
import net.minecraft.block.state.BlockState;
import net.minecraft.block.state.property.Property;

/**
 * The assemblies of {@code catalog/assemblies.json} with the blocks of Minecraft 1.12.2. The catalog uses
 * the property names of the newest family; 1.12.2, as 1.8, differs in four places, translated here:
 * <ul>
 * <li>{@code lit}: 1.12.2 has pairs of blocks instead of a property (redstone_lamp / lit_redstone_lamp,
 * furnace / lit_furnace, unlit_redstone_torch / redstone_torch, redstone_ore / lit_redstone_ore).
 * The entries take the identifier of the unlit block; {@code lit=true} selects the lit block, which
 * has no entry of its own.</li>
 * <li>{@code tall_plant}: one block, {@code double_plant}, holds the six plants in its
 * {@code variant} property, so the assembly gives one entry per value
 * ({@code variantProps {"variant": …}}, keys {@code sunflower}, {@code double_grass}…).</li>
 * <li>{@code double_chest}: chests have no {@code type} property before 1.13; two chests next to
 * each other are drawn as the large chest by the chest block entity renderer.</li>
 * <li>{@code extended_piston}: the second part is the {@code piston_head} block (type
 * {@code normal} or {@code sticky} as the body, same facing).</li>
 * </ul>
 * Predicates: {@code door} = DoorBlock, {@code bed} = BedBlock, {@code tall_plant} =
 * DoublePlantBlock, {@code double_chest} = ChestBlock (chest and trapped chest; the ender chest is
 * another class), {@code extended_piston} = PistonBaseBlock, {@code crop} = the blocks with growth
 * stages in {@code age} (WheatBlock with carrots and potatoes, NetherWartBlock, StemBlock,
 * CocoaBlock), {@code lit} = the unlit block of a pair.
 */
final class Assemblies112 {
    /** Unlit block → lit block, by identifier. */
    static final Map<String, String> LIT_PAIRS;

    static {
        Map<String, String> pairs = new LinkedHashMap<String, String>();
        pairs.put("minecraft:redstone_lamp", "minecraft:lit_redstone_lamp");
        pairs.put("minecraft:furnace", "minecraft:lit_furnace");
        pairs.put("minecraft:unlit_redstone_torch", "minecraft:redstone_torch");
        pairs.put("minecraft:redstone_ore", "minecraft:lit_redstone_ore");
        LIT_PAIRS = Collections.unmodifiableMap(pairs);
    }

    private static final Set<String> LIT_BLOCKS = new HashSet<String>(LIT_PAIRS.values());
    private static final Set<String> KNOWN_PREDICATES = new HashSet<String>(Arrays.asList("door", "bed",
            "tall_plant", "double_chest", "extended_piston", "crop", "lit"));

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

    /** One entry of an assembly for one block. */
    static final class Resolved {
        final Assembly assembly;
        /** The catalog's key ({@code fixedVariant}), or null. */
        final String fixedVariant;
        final Map<String, Object> variantProps;
        /** The block state the entry stands for (variant applied, before the parts' own states). */
        final BlockState state;
        final List<Part> parts;

        Resolved(Assembly assembly, String fixedVariant, Map<String, Object> variantProps, BlockState state,
                List<Part> parts) {
            this.assembly = assembly;
            this.fixedVariant = fixedVariant;
            this.variantProps = variantProps;
            this.state = state;
            this.parts = parts;
        }
    }

    private final List<Assembly> assemblies;
    private final Set<String> unknownPredicates = new HashSet<String>();

    Assemblies112(List<Assembly> assemblies) {
        this.assemblies = assemblies;
        for (Assembly assembly : assemblies) {
            if (!KNOWN_PREDICATES.contains(assembly.match)) {
                unknownPredicates.add(assembly.name + " (" + assembly.match + ")");
            }
        }
    }

    /** Assemblies whose predicate this adapter does not implement: they match no block of 1.12.2. */
    Set<String> unknownPredicates() {
        return unknownPredicates;
    }

    /** True for the lit block of a pair: it is drawn by the {@code lit} entries of the unlit block. */
    static boolean coveredByPair(Block block) {
        return LIT_BLOCKS.contains(BlockStates112.id(block));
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
            return block instanceof DoublePlantBlock;
        } else if ("double_chest".equals(predicate)) {
            return block instanceof ChestBlock;
        } else if ("extended_piston".equals(predicate)) {
            return block instanceof PistonBaseBlock;
        } else if ("crop".equals(predicate)) {
            return block instanceof WheatBlock || block instanceof NetherWartBlock || block instanceof StemBlock
                    || block instanceof CocoaBlock;
        } else if ("lit".equals(predicate)) {
            return LIT_PAIRS.containsKey(BlockStates112.id(block));
        }
        return false;
    }

    /**
     * The entries of {@code assembly} for {@code block}.
     *
     * @throws IllegalStateException when the catalog names a property or value 1.12.2 does not have and
     *         that no translation covers
     */
    List<Resolved> expand(Assembly assembly, Block block) {
        List<Resolved> result = new ArrayList<Resolved>();
        BlockState base = block.defaultState();
        String match = assembly.match;
        if ("tall_plant".equals(match)) {
            Property variant = BlockStates112.property(base, "variant");
            if (variant == null) {
                throw new IllegalStateException(BlockStates112.id(block) + " has no variant property");
            }
            for (String value : BlockStates112.valueNames(variant)) {
                BlockState state = BlockStates112.with(base, "variant", value);
                Map<String, Object> props = new LinkedHashMap<String, Object>();
                props.put("variant", value);
                result.add(new Resolved(assembly, null, props, state, parts(assembly, state)));
            }
            return result;
        }
        if (!assembly.variants.isEmpty()) {
            for (Assembly.Variant variant : assembly.variants) {
                BlockState state = variantState(assembly, block, base, variant.state);
                result.add(new Resolved(assembly, variant.key, Collections.<String, Object>emptyMap(), state,
                        parts(assembly, state)));
            }
            return result;
        }
        if (assembly.variantsFrom != null) {
            Property property = BlockStates112.property(base, assembly.variantsFrom.property);
            if (property == null) {
                throw new IllegalStateException(BlockStates112.id(block) + " has no property "
                        + assembly.variantsFrom.property + " (assembly " + assembly.name + ")");
            }
            for (String value : BlockStates112.valueNames(property)) {
                BlockState state = BlockStates112.with(base, property.getName(), value);
                result.add(new Resolved(assembly, assembly.variantsFrom.keyFor(value),
                        Collections.<String, Object>emptyMap(), state, parts(assembly, state)));
            }
            return result;
        }
        result.add(new Resolved(assembly, null, Collections.<String, Object>emptyMap(), base, parts(assembly, base)));
        return result;
    }

    private static BlockState variantState(Assembly assembly, Block block, BlockState base,
            Map<String, String> state) {
        if ("lit".equals(assembly.match)) {
            Map<String, String> rest = new LinkedHashMap<String, String>(state);
            String lit = rest.remove("lit");
            BlockState chosen = base;
            if ("true".equals(lit)) {
                chosen = BlockStates112.block(LIT_PAIRS.get(BlockStates112.id(block))).defaultState();
            } else if (lit != null && !"false".equals(lit)) {
                throw new IllegalStateException("assembly " + assembly.name + ": lit=" + lit + " is not a boolean");
            }
            return apply(chosen, rest, assembly);
        }
        return apply(base, state, assembly);
    }

    private static List<Part> parts(Assembly assembly, BlockState state) {
        String match = assembly.match;
        int[] rotation = rotationFromNorth(state);
        List<Part> parts = new ArrayList<Part>(assembly.parts.size());
        for (int i = 0; i < assembly.parts.size(); i++) {
            Assembly.Part part = assembly.parts.get(i);
            BlockState partState;
            if ("double_chest".equals(match)) {
                // No type property before 1.13: both halves are the same chest state.
                Map<String, String> rest = new LinkedHashMap<String, String>(part.state);
                rest.remove("type");
                partState = apply(state, rest, assembly);
            } else if ("extended_piston".equals(match) && i > 0) {
                partState = pistonHead(state, part.state, assembly);
            } else {
                partState = apply(state, part.state, assembly);
            }
            int dx = rotation[0] * part.dx + rotation[1] * part.dz;
            int dz = rotation[2] * part.dx + rotation[3] * part.dz;
            parts.add(new Part(partState, dx, part.dy, dz));
        }
        return parts;
    }

    /** The piston head that goes with an extended piston body: same facing, sticky as the body. */
    private static BlockState pistonHead(BlockState body, Map<String, String> partState, Assembly assembly) {
        BlockState head = BlockStates112.block("minecraft:piston_head").defaultState();
        Property facing = BlockStates112.property(body, "facing");
        if (facing != null) {
            head = BlockStates112.with(head, "facing", BlockStates112.valueName(facing, body.get(facing)));
        }
        boolean sticky = "minecraft:sticky_piston".equals(BlockStates112.id(body.getBlock()));
        head = BlockStates112.with(head, "type", sticky ? "sticky" : "normal");
        return apply(head, partState, assembly);
    }

    private static BlockState apply(BlockState state, Map<String, String> properties, Assembly assembly) {
        BlockState result = state;
        for (Map.Entry<String, String> property : properties.entrySet()) {
            try {
                result = BlockStates112.with(result, property.getKey(), property.getValue());
            } catch (IllegalArgumentException e) {
                throw new IllegalStateException("assembly " + assembly.name + ": " + e.getMessage(), e);
            }
        }
        return result;
    }

    /**
     * The 2 × 2 matrix (x' = a·x + b·z, z' = c·x + d·z) that turns the catalog's offsets, written for
     * {@code facing=north}, to the facing of {@code state}; identity without a horizontal facing.
     */
    private static int[] rotationFromNorth(BlockState state) {
        Property facing = BlockStates112.property(state, "facing");
        String value = facing == null ? "north" : BlockStates112.valueName(facing, state.get(facing));
        Map<String, int[]> rotations = ROTATIONS;
        int[] rotation = rotations.get(value);
        return rotation == null ? rotations.get("north") : rotation;
    }

    private static final Map<String, int[]> ROTATIONS = new HashMap<String, int[]>();

    static {
        ROTATIONS.put("north", new int[] {1, 0, 0, 1});
        // Clockwise seen from above: north (0, -1) → east (1, 0).
        ROTATIONS.put("east", new int[] {0, -1, 1, 0});
        ROTATIONS.put("south", new int[] {-1, 0, 0, -1});
        ROTATIONS.put("west", new int[] {0, 1, -1, 0});
    }
}
