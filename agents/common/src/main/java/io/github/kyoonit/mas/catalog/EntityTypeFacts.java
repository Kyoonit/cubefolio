package io.github.kyoonit.mas.catalog;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * One registered entity type as the adapter reads it from the game (wave 04, section 6.1), before
 * {@link EntityEntries} adds its group from the catalog and expands its variants.
 */
public final class EntityTypeFacts {
    /** Namespaced identifier of the type, for example {@code minecraft:zombie}. */
    public final String id;
    /** Display names by language code; {@code en_us} is required. */
    public final Map<String, String> names;
    /**
     * Group derived from the game's own category (26.x: {@code MobCategory}; 1.8: the creature types
     * of the spawn lists), or null when the game says nothing useful ({@code MISC}, no category). The
     * catalog's explicit table always wins over it.
     */
    public final String gameGroup;
    /** The game has a spawn egg for this type in this version (AGENT_PROTOCOL.md, 4.3, D-47). */
    public final boolean spawnable;

    public EntityTypeFacts(String id, Map<String, String> names, String gameGroup, boolean spawnable) {
        if (id == null || names == null || names.get("en_us") == null) {
            throw new NullPointerException("id and an en_us name are required");
        }
        this.id = id;
        this.names = Collections.unmodifiableMap(new LinkedHashMap<String, String>(names));
        this.gameGroup = gameGroup;
        this.spawnable = spawnable;
    }
}
