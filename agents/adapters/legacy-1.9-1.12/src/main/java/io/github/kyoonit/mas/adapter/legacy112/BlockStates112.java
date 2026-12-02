package io.github.kyoonit.mas.adapter.legacy112;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import net.minecraft.block.Block;
import net.minecraft.block.state.BlockState;
import net.minecraft.block.state.property.Property;
import net.minecraft.resource.Identifier;

/**
 * Block states as text, the form an entry's {@code data.state} takes:
 * {@code minecraft:wooden_door[facing=north,half=lower,hinge=left,open=false,powered=false]}, the
 * properties sorted by name, the values as the game names them ({@link Property#getName(Comparable)}).
 * Parsing gives back the very same state; anything the game does not know is an explicit error.
 */
final class BlockStates112 {
    private BlockStates112() {
    }

    static String id(Block block) {
        Object key = Block.REGISTRY.getKey(block);
        if (key == null) {
            throw new IllegalStateException("a block has no registry name: " + block);
        }
        return key.toString();
    }

    static String serialize(BlockState state) {
        List<Property> properties = sortedProperties(state);
        StringBuilder text = new StringBuilder(id(state.getBlock()));
        if (!properties.isEmpty()) {
            text.append('[');
            for (int i = 0; i < properties.size(); i++) {
                Property property = properties.get(i);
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
        Identifier key = new Identifier(id);
        if (!Block.REGISTRY.containsKey(key)) {
            throw new IllegalArgumentException("no block " + id + " in this version");
        }
        return (Block) Block.REGISTRY.get(key);
    }

    /** {@code state} with the property of that name set to the value of that name. */
    static BlockState with(BlockState state, String name, String value) {
        Property property = property(state, name);
        if (property == null) {
            throw new IllegalArgumentException(id(state.getBlock()) + " has no property " + name);
        }
        for (Object candidate : property.values()) {
            Comparable<?> comparable = (Comparable<?>) candidate;
            if (valueName(property, comparable).equals(value)) {
                return set(state, property, comparable);
            }
        }
        throw new IllegalArgumentException(id(state.getBlock()) + " property " + name + " has no value " + value);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static BlockState set(BlockState state, Property property, Comparable value) {
        return state.set(property, value);
    }

    /** The property of that name, or null. */
    static Property property(BlockState state, String name) {
        for (Object candidate : state.properties()) {
            Property property = (Property) candidate;
            if (property.getName().equals(name)) {
                return property;
            }
        }
        return null;
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    static String valueName(Property property, Comparable<?> value) {
        return property.getName((Comparable) value);
    }

    /** The values of a property as the game names them, in the game's order. */
    static List<String> valueNames(Property property) {
        List<String> names = new ArrayList<String>();
        for (Object value : property.values()) {
            names.add(valueName(property, (Comparable<?>) value));
        }
        return names;
    }

    private static List<Property> sortedProperties(BlockState state) {
        List<Property> properties = new ArrayList<Property>();
        for (Object key : ((Map<?, ?>) state.values()).keySet()) {
            properties.add((Property) key);
        }
        Collections.sort(properties, new Comparator<Property>() {
            @Override
            public int compare(Property a, Property b) {
                return a.getName().compareTo(b.getName());
            }
        });
        return properties;
    }
}
