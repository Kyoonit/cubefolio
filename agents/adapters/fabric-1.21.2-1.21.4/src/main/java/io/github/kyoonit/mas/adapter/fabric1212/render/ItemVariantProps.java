package io.github.kyoonit.mas.adapter.fabric1212.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.github.kyoonit.mas.catalog.ComponentVariantProps;
import java.util.Map;

/**
 * The variant properties of a creative stack of Minecraft 1.21.2 to 1.21.4, read from its component
 * patch as the game's codec writes it to JSON: those of {@link ComponentVariantProps} (agents/common,
 * shared with the 1.21.5-1.21.11 and 26.x agents), plus two forms that only 1.20.5 to 1.21.4 write,
 * so that a painting and the ominous banner keep the readable key they have in 1.20.1 and in 1.21.5
 * and later, instead of a fingerprint of their data:
 *
 * <ul>
 * <li>{@code minecraft:entity_data} of a painting ({@code {"id":"minecraft:painting","variant":…}},
 * written by {@code CreativeModeTabs} through {@code Painting.VARIANT_MAP_CODEC}) → {@code painting},
 * the variant's identifier (1.21.5 and later write a {@code minecraft:painting/variant}
 * component);</li>
 * <li>{@code minecraft:item_name} or {@code minecraft:custom_name} given as a string that holds a JSON
 * text component with a translation key ({@code ComponentSerialization.FLAT_CODEC} of these
 * versions' {@code DataComponents}; 1.21.5 and later write the component itself) → {@code name},
 * the last part of the key (ominous banner), as {@link ComponentVariantProps} reads the object
 * form.</li>
 * </ul>
 *
 * Same reading as the fabric-1.20.5-1.21.1 agent, whose versions write the same forms.
 */
final class ItemVariantProps {
    private static final String PAINTING = "minecraft:painting";
    private static final String[] NAME_COMPONENTS = {"minecraft:item_name", "minecraft:custom_name"};

    private ItemVariantProps() {
    }

    /** A fresh mutable map, as {@link ComponentVariantProps#of} gives it, completed with the forms above. */
    static Map<String, Object> of(JsonElement patch) {
        Map<String, Object> props = ComponentVariantProps.of(patch);
        if (patch == null || !patch.isJsonObject()) {
            return props;
        }
        JsonObject components = patch.getAsJsonObject();
        JsonElement entity = components.get("minecraft:entity_data");
        if (entity != null && entity.isJsonObject()) {
            JsonObject data = entity.getAsJsonObject();
            String id = string(data.get("id"));
            String variant = string(data.get("variant"));
            if (PAINTING.equals(id) && variant != null && !variant.isEmpty()) {
                props.put("painting", variant);
            }
        }
        for (String component : NAME_COMPONENTS) {
            String key = translationKey(string(components.get(component)));
            if (key != null && !props.containsKey("name")) {
                props.put("name", key.substring(key.lastIndexOf('.') + 1));
            }
        }
        return props;
    }

    /** The translation key of a text component written as JSON, or null. */
    private static String translationKey(String json) {
        if (json == null) {
            return null;
        }
        JsonElement text;
        try {
            text = JsonParser.parseString(json);
        } catch (RuntimeException notJson) {
            return null;
        }
        if (!text.isJsonObject()) {
            return null;
        }
        String key = string(text.getAsJsonObject().get("translate"));
        return key == null || key.isEmpty() ? null : key;
    }

    private static String string(JsonElement value) {
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() ? value.getAsString()
                : null;
    }
}
