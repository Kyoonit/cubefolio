package io.github.kyoonit.mas.catalog;

/**
 * One value of a {@code discover} dimension of the entity catalog, read from the game: a registry
 * entry ({@code minecraft:black}), an enumeration constant or a packed number.
 */
public final class DiscoveredValue {
    /** What replaces {@code $value} in the dimension's {@code nbt} template, exactly as the game writes it. */
    public final String value;
    /**
     * Key part of the variant ({@code [a-z0-9_-]+}), or null: {@link EntityEntries} then derives it from
     * {@link #value} (path of a namespaced identifier, sanitized).
     */
    public final String key;

    public DiscoveredValue(String value, String key) {
        if (value == null) {
            throw new NullPointerException("value");
        }
        this.value = value;
        this.key = key;
    }
}
