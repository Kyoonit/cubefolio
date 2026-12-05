package io.github.kyoonit.mas.adapter.legacy114;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import net.minecraft.block.Block;
import net.minecraft.block.state.BlockState;
import net.minecraft.resource.Identifier;
import net.minecraft.state.property.Property;

/**
 * Block states as text, {@code minecraft:oak_door[facing=north,half=lower,…]}, properties sorted by
 * name: written and read with the game's own property names and values, the same text in 1.13 and
 * 1.14 (the game's {@code BlockStateParser.serialize} changed its signature between them).
 */
final class BlockStates114 {
    private BlockStates114() {
    }

    static String id(Block block) {
        Identifier key = GameRegistries.blockId(block);
        if (key == null) {
            throw new IllegalStateException("a block has no registry name: " + block);
        }
        return key.toString();
    }

    static String serialize(BlockState state) {
        List<Property<?>> properties = sortedProperties(state);
        StringBuilder text = new StringBuilder(id(state.getBlock()));
        if (!properties.isEmpty()) {
            text.append('[');
            for (int i = 0; i < properties.size(); i++) {
                Property<?> property = properties.get(i);
                if (i > 0) {
                    text.append(',');
                }
                text.append(property.getName()).append('=').append(valueName(property, state.get(property)));
            }
            text.append(']');
        }
        return text.toString();
    }

    /**
     * @throws IllegalArgumentException when the block, a property or a value is unknown in this
     *         version, or the text is malformed
     */
    static BlockState parse(String text) {
        int open = text.indexOf('[');
        String id = open < 0 ? text : text.substring(0, open);
        Block block = block(id);
        BlockState state = block.defaultState();
        if (open < 0) {
            return state;
        }
        if (!text.endsWith("]")) {
            throw new IllegalArgumentException("malformed block state \"" + text + "\"");
        }
        String body = text.substring(open + 1, text.length() - 1);
        if (body.isEmpty()) {
            return state;
        }
        for (String pair : body.split(",")) {
            int equals = pair.indexOf('=');
            if (equals <= 0 || equals == pair.length() - 1) {
                throw new IllegalArgumentException("malformed property \"" + pair + "\" in \"" + text + "\"");
            }
            state = with(state, pair.substring(0, equals), pair.substring(equals + 1));
        }
        return state;
    }

    /** The block of that identifier; never the default block the registry falls back to. */
    static Block block(String id) {
        Identifier key;
        try {
            key = new Identifier(id);
        } catch (RuntimeException malformed) {
            throw new IllegalArgumentException("\"" + id + "\" is not a game identifier");
        }
        Block block = GameRegistries.block(key);
        if (block == null) {
            throw new IllegalArgumentException("no block " + id + " in this version");
        }
        return block;
    }

    /** {@code state} with the property of that name set to the value of that name. */
    static BlockState with(BlockState state, String name, String value) {
        Property<?> property = property(state, name);
        if (property == null) {
            throw new IllegalArgumentException(id(state.getBlock()) + " has no property " + name);
        }
        return set(state, property, value);
    }

    /**
     * {@code state} with each property of {@code values} set. A property the block lacks is an error
     * when {@code strict}, skipped otherwise.
     */
    static BlockState withProperties(BlockState state, Map<String, String> values, boolean strict) {
        BlockState result = state;
        for (Map.Entry<String, String> entry : values.entrySet()) {
            if (property(result, entry.getKey()) == null && !strict) {
                continue;
            }
            result = with(result, entry.getKey(), entry.getValue());
        }
        return result;
    }

    private static <T extends Comparable<T>> BlockState set(BlockState state, Property<T> property, String value) {
        for (T candidate : property.values()) {
            if (property.getName(candidate).equals(value)) {
                return state.set(property, candidate);
            }
        }
        throw new IllegalArgumentException(id(state.getBlock()) + " property " + property.getName()
                + " has no value " + value);
    }

    /** The property of that name, or null. */
    static Property<?> property(BlockState state, String name) {
        for (Property<?> property : state.properties()) {
            if (property.getName().equals(name)) {
                return property;
            }
        }
        return null;
    }

    /** The name of the property's value in {@code state}, or null when the block has no such property. */
    static String value(BlockState state, String name) {
        Property<?> property = property(state, name);
        return property == null ? null : valueName(property, state.get(property));
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    static String valueName(Property property, Comparable<?> value) {
        return property.getName((Comparable) value);
    }

    /** The values of a property as the game names them, in the game's order. */
    static List<String> valueNames(Property<?> property) {
        List<String> names = new ArrayList<String>();
        for (Object value : property.values()) {
            names.add(valueName(property, (Comparable<?>) value));
        }
        return names;
    }

    private static List<Property<?>> sortedProperties(BlockState state) {
        List<Property<?>> properties = new ArrayList<Property<?>>(state.properties());
        Collections.sort(properties, new Comparator<Property<?>>() {
            @Override
            public int compare(Property<?> a, Property<?> b) {
                return a.getName().compareTo(b.getName());
            }
        });
        return properties;
    }
}
