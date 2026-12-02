package io.github.kyoonit.mas.catalog;

import java.util.List;

/** The adapter's side of a {@code discover} dimension: the values the game exposes for a source name. */
public interface VariantValueSource {
    /**
     * The values of a source named in the catalog ({@code registry:minecraft:cat_variant},
     * {@code dye_color}…), in any order (they are sorted by key). An empty list: the dimension does not
     * exist in this version, and adds no variant.
     *
     * @throws IllegalArgumentException for a source this adapter does not know (a catalog defect)
     */
    List<DiscoveredValue> values(String source);
}
