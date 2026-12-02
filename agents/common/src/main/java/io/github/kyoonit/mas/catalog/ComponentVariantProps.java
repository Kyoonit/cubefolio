package io.github.kyoonit.mas.catalog;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * What distinguishes a creative stack from the other stacks of its item, read from its data
 * components (Minecraft 1.20.5 and later) as the game's codec writes them to JSON, for readable
 * variant keys (plan of wave 03, 2.2): one property, whose value is a game identifier where possible.
 * Used by the adapters that read component patches (fabric-26, fabric-1.21.5-1.21.11); before 1.20.5
 * a stack carries NBT instead, read by the adapter itself.
 *
 * <ul>
 * <li>{@code potion_contents} → {@code potion} (potions, splash and lingering potions, tipped arrows);</li>
 * <li>{@code stored_enchantments} or {@code enchantments} with one enchantment → {@code enchantment}
 * and {@code level};</li>
 * <li>{@code instrument} → {@code instrument}; {@code fireworks} → {@code flight_duration};
 * {@code ominous_bottle_amplifier} → {@code amplifier}; {@code painting/variant} → {@code painting};</li>
 * <li>{@code block_state} → its properties (light level, test block mode);</li>
 * <li>{@code suspicious_stew_effects} → {@code effect} (effect ids joined by {@code +});</li>
 * <li>{@code item_name} or {@code custom_name} given by a translation key → {@code name}, the last
 * part of the key (ominous banner);</li>
 * <li>any other component whose value is a plain value → that value, named after the component.</li>
 * </ul>
 *
 * Anything else adds nothing: {@link VariantKeys} then tells equal candidates apart with a
 * fingerprint of the stack's data. Removed components ({@code !name}) are ignored.
 */
public final class ComponentVariantProps {
    private static final String MINECRAFT = "minecraft:";

    private ComponentVariantProps() {
    }

    /**
     * The variant properties of a component patch (a JSON object keyed by component id); a fresh
     * mutable map, in the patch's order, empty when {@code patch} is null or not an object. Values are
     * String, Long (integral numbers) or Boolean.
     */
    public static Map<String, Object> of(JsonElement patch) {
        Map<String, Object> props = new LinkedHashMap<String, Object>();
        if (patch == null || !patch.isJsonObject()) {
            return props;
        }
        for (Map.Entry<String, JsonElement> entry : patch.getAsJsonObject().entrySet()) {
            String component = entry.getKey();
            JsonElement value = entry.getValue();
            if (component.startsWith("!")) {
                continue;
            }
            switch (component) {
                case "minecraft:potion_contents":
                    potion(value, props);
                    break;
                case "minecraft:stored_enchantments":
                case "minecraft:enchantments":
                    enchantments(value, props);
                    break;
                case "minecraft:instrument":
                    putPlain(props, "instrument", value);
                    break;
                case "minecraft:fireworks":
                    if (value.isJsonObject()) {
                        putPlain(props, "flight_duration", value.getAsJsonObject().get("flight_duration"));
                    }
                    break;
                case "minecraft:ominous_bottle_amplifier":
                    putPlain(props, "amplifier", value);
                    break;
                case "minecraft:painting/variant":
                    putPlain(props, "painting", value);
                    break;
                case "minecraft:block_state":
                    if (value.isJsonObject()) {
                        for (Map.Entry<String, JsonElement> property : value.getAsJsonObject().entrySet()) {
                            putPlain(props, property.getKey(), property.getValue());
                        }
                    }
                    break;
                case "minecraft:suspicious_stew_effects":
                    stewEffects(value, props);
                    break;
                case "minecraft:item_name":
                case "minecraft:custom_name":
                    name(value, props);
                    break;
                default:
                    putPlain(props, shortName(component), value);
                    break;
            }
        }
        return props;
    }

    private static void potion(JsonElement value, Map<String, Object> props) {
        if (value.isJsonPrimitive()) {
            putPlain(props, "potion", value);
        } else if (value.isJsonObject()) {
            putPlain(props, "potion", value.getAsJsonObject().get("potion"));
        }
    }

    private static void enchantments(JsonElement value, Map<String, Object> props) {
        if (!value.isJsonObject()) {
            return;
        }
        JsonObject levels = value.getAsJsonObject();
        // Before 1.21.5: {levels: {id: level}, show_in_tooltip}; since: {id: level}.
        if (levels.has("levels") && levels.get("levels").isJsonObject()) {
            levels = levels.getAsJsonObject("levels");
        }
        // JsonObject.size() is missing from Gson 2.2.4.
        if (levels.entrySet().size() == 1) {
            Map.Entry<String, JsonElement> only = levels.entrySet().iterator().next();
            props.put("enchantment", only.getKey());
            putPlain(props, "level", only.getValue());
        }
    }

    private static void stewEffects(JsonElement value, Map<String, Object> props) {
        if (!value.isJsonArray()) {
            return;
        }
        List<String> ids = new ArrayList<String>();
        for (JsonElement effect : (JsonArray) value) {
            if (effect.isJsonObject() && effect.getAsJsonObject().has("id")) {
                ids.add(effect.getAsJsonObject().get("id").getAsString());
            }
        }
        if (!ids.isEmpty()) {
            props.put("effect", String.join("+", ids));
        }
    }

    private static void name(JsonElement value, Map<String, Object> props) {
        String key = null;
        if (value.isJsonObject() && value.getAsJsonObject().has("translate")) {
            key = value.getAsJsonObject().get("translate").getAsString();
        }
        if (key != null && !key.isEmpty()) {
            props.put("name", key.substring(key.lastIndexOf('.') + 1));
        }
    }

    private static String shortName(String component) {
        String name = component.startsWith(MINECRAFT) ? component.substring(MINECRAFT.length()) : component;
        return name.replace('/', '_');
    }

    /** Puts a plain value (string, integral number, boolean); anything else is left out. */
    private static void putPlain(Map<String, Object> props, String name, JsonElement value) {
        if (value == null || !value.isJsonPrimitive()) {
            return;
        }
        JsonPrimitive primitive = value.getAsJsonPrimitive();
        if (primitive.isBoolean()) {
            props.put(name, primitive.getAsBoolean());
        } else if (primitive.isNumber()) {
            BigDecimal number = primitive.getAsBigDecimal().stripTrailingZeros();
            boolean integral = number.scale() <= 0 && number.abs().compareTo(BigDecimal.valueOf(Long.MAX_VALUE)) <= 0;
            if (integral) {
                props.put(name, number.longValueExact());
            } else {
                props.put(name, number.toPlainString());
            }
        } else {
            props.put(name, primitive.getAsString());
        }
    }
}
