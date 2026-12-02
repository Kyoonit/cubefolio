package io.github.kyoonit.mas.catalog;

import io.github.kyoonit.mas.protocol.Protocol;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One assembly of {@code catalog/assemblies.json}: several block states drawn together for a block
 * view (RENDERING_GUIDE.md, section 7), such as the two halves of a door.
 *
 * <h2>How an adapter enumerates assemblies</h2>
 * For each block, the adapter takes the <b>first</b> assembly of {@link AssemblyCatalog#assemblies()}
 * whose predicate {@link #match} is true for that block (the adapter implements each predicate with
 * the classes of its game version: {@code door}, {@code bed}, {@code tall_plant},
 * {@code double_chest}, {@code extended_piston}, {@code crop}, {@code lit}). Then:
 * <ul>
 * <li>{@link #variants} not empty: one {@code block} entry per variant, with
 * {@code fixedVariant} = {@link Variant#key};</li>
 * <li>{@link #variantsFrom} not null: one entry per value of that block property, with
 * {@code fixedVariant} = {@link VariantsFrom#keyFor}(value);</li>
 * <li>otherwise one single entry, with {@code fixedVariant} null.</li>
 * </ul>
 * The {@code data} of such an entry is {@code { "assembly": <name>, "variant": <key or null>,
 * "state": <the block state> }} plus whatever the adapter needs to draw it again. A block covered by
 * an assembly gets no extra "default state" entry.
 *
 * <h2>Drawing</h2>
 * Each {@link Part} is the block's state with {@link Part#state} applied, then the variant's state
 * applied to every part, placed at its offset. Offsets are in blocks, in the orientation of the
 * default state; the adapter turns them with {@code facing} when the block is not in its default
 * orientation. Property names are those of the newest family; an adapter whose game names them
 * otherwise (1.8: paired blocks such as {@code lit_redstone_lamp}, chests without {@code type})
 * translates, and its documentation says so.
 */
public final class Assembly {
    /** One block of the assembly. */
    public static final class Part {
        /** Offset in blocks from the origin: x to the east, y up, z to the south. */
        public final int dx;
        public final int dy;
        public final int dz;
        /** Properties set on the block state for this part (game names, values as text). */
        public final Map<String, String> state;

        public Part(int dx, int dy, int dz, Map<String, String> state) {
            this.dx = dx;
            this.dy = dy;
            this.dz = dz;
            this.state = Collections.unmodifiableMap(new LinkedHashMap<String, String>(state));
        }
    }

    /** A named variant: the same parts with more properties set on each. */
    public static final class Variant {
        /** The variant key ({@code [a-z0-9_.-]{1,64}}). */
        public final String key;
        public final Map<String, String> state;

        public Variant(String key, Map<String, String> state) {
            this.key = key;
            this.state = Collections.unmodifiableMap(new LinkedHashMap<String, String>(state));
        }
    }

    /** One variant per value of a block property, for example each {@code age} of a crop. */
    public static final class VariantsFrom {
        /** The block property, for example {@code age}. */
        public final String property;
        /** The key, with {@code {value}} standing for the property value, for example {@code stage-{value}}. */
        public final String keyPattern;

        public VariantsFrom(String property, String keyPattern) {
            this.property = property;
            this.keyPattern = keyPattern;
        }

        /**
         * The key for one value of {@link #property}: {@code {value}} replaced by
         * {@link VariantKeys#sanitize}(value), for example {@code stage-3}.
         *
         * @throws IllegalArgumentException when the result is not a valid variant key
         */
        public String keyFor(String value) {
            String key = keyPattern.replace(VALUE, VariantKeys.sanitize(value));
            if (!Protocol.isVariantKey(key)) {
                throw new IllegalArgumentException("\"" + key + "\" is not a valid variant key");
            }
            return key;
        }
    }

    static final String VALUE = "{value}";

    public final String name;
    /** Name of the predicate an adapter implements for its version. */
    public final String match;
    /** At least one. */
    public final List<Part> parts;
    /** May be empty. */
    public final List<Variant> variants;
    /** Null when absent; never set together with a non-empty {@link #variants}. */
    public final VariantsFrom variantsFrom;
    /** What the adapter has to know to draw it (orientation, other blocks), or null. */
    public final String description;

    public Assembly(String name, String match, List<Part> parts, List<Variant> variants, VariantsFrom variantsFrom,
            String description) {
        this.name = name;
        this.match = match;
        this.parts = Collections.unmodifiableList(new ArrayList<Part>(parts));
        this.variants = Collections.unmodifiableList(new ArrayList<Variant>(variants));
        this.variantsFrom = variantsFrom;
        this.description = description;
    }
}
