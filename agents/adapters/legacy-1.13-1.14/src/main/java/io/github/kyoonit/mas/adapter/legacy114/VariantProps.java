package io.github.kyoonit.mas.adapter.legacy114;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;
import net.minecraft.entity.living.effect.StatusEffect;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtElement;
import net.minecraft.nbt.NbtList;
import net.minecraft.nbt.NbtNumber;
import net.minecraft.nbt.NbtString;
import net.minecraft.resource.Identifier;

/**
 * The {@code variantProps} of an item stack, read from its tag as {@code fabric-1.15-1.16} reads it
 * (the same tags in 1.13 and 1.14): {@code Potion} → {@code potion}, one stored or applied
 * enchantment → {@code enchantment} and {@code level}, {@code Fireworks.Flight} →
 * {@code flight_duration}, {@code BlockStateTag} → its properties, the effects of a suspicious stew
 * (1.14) → {@code effect}, {@code display.Name} → its translation key's last part, any other plain
 * value under its key in snake case; {@code HideFlags}, {@code Damage}, {@code RepairCost} left out.
 */
final class VariantProps {
    private VariantProps() {
    }

    static Map<String, Object> of(NbtCompound tag) {
        Map<String, Object> props = new LinkedHashMap<String, Object>();
        if (tag == null) {
            return props;
        }
        for (String key : new TreeSet<String>(tag.getKeys())) {
            NbtElement value = tag.get(key);
            if ("Potion".equals(key)) {
                putPlain(props, "potion", value);
            } else if ("StoredEnchantments".equals(key) || "Enchantments".equals(key)) {
                enchantments(value, props);
            } else if ("Fireworks".equals(key)) {
                if (value instanceof NbtCompound) {
                    putPlain(props, "flight_duration", ((NbtCompound) value).get("Flight"));
                }
            } else if ("BlockStateTag".equals(key)) {
                if (value instanceof NbtCompound) {
                    NbtCompound state = (NbtCompound) value;
                    for (String property : new TreeSet<String>(state.getKeys())) {
                        putPlain(props, property, state.get(property));
                    }
                }
            } else if ("Effects".equals(key)) {
                stewEffects(value, props);
            } else if ("display".equals(key)) {
                if (value instanceof NbtCompound) {
                    name(((NbtCompound) value).get("Name"), props);
                }
            } else if (!"HideFlags".equals(key) && !"Damage".equals(key) && !"RepairCost".equals(key)) {
                putPlain(props, snakeCase(key), value);
            }
        }
        return props;
    }

    private static void enchantments(NbtElement value, Map<String, Object> props) {
        if (!(value instanceof NbtList)) {
            return;
        }
        NbtList list = (NbtList) value;
        if (list.size() != 1 || !(list.get(0) instanceof NbtCompound)) {
            return;
        }
        NbtCompound only = (NbtCompound) list.get(0);
        NbtElement id = only.get("id");
        if (id instanceof NbtString) {
            Identifier location = identifier(id.asString());
            props.put("enchantment", location == null ? id.asString() : location.toString());
            putPlain(props, "level", only.get("lvl"));
        }
    }

    private static void stewEffects(NbtElement value, Map<String, Object> props) {
        if (!(value instanceof NbtList)) {
            return;
        }
        List<String> ids = new ArrayList<String>();
        NbtList list = (NbtList) value;
        for (int i = 0; i < list.size(); i++) {
            NbtElement effect = list.get(i);
            if (!(effect instanceof NbtCompound)) {
                continue;
            }
            NbtElement number = ((NbtCompound) effect).get("EffectId");
            if (number instanceof NbtNumber) {
                int effectId = ((NbtNumber) number).getInt();
                StatusEffect statusEffect = StatusEffect.byId(effectId);
                Identifier key = statusEffect == null ? null : GameRegistries.statusEffectId(statusEffect);
                ids.add(key == null ? Integer.toString(effectId) : key.toString());
            }
        }
        if (!ids.isEmpty()) {
            StringBuilder joined = new StringBuilder();
            for (String id : ids) {
                if (joined.length() > 0) {
                    joined.append('+');
                }
                joined.append(id);
            }
            props.put("effect", joined.toString());
        }
    }

    /** {@code display.Name} is a JSON text component; its translation key names the variant. */
    private static void name(NbtElement value, Map<String, Object> props) {
        if (!(value instanceof NbtString)) {
            return;
        }
        String key = null;
        try {
            JsonElement json = new JsonParser().parse(value.asString());
            if (json.isJsonObject() && json.getAsJsonObject().has("translate")) {
                key = json.getAsJsonObject().get("translate").getAsString();
            }
        } catch (RuntimeException notJson) {
            return;
        }
        if (key != null && !key.isEmpty()) {
            props.put("name", key.substring(key.lastIndexOf('.') + 1));
        }
    }

    /** {@code CustomModelData} → {@code custom_model_data}. */
    private static String snakeCase(String key) {
        return key.replaceAll("([a-z0-9])([A-Z])", "$1_$2").toLowerCase(Locale.ROOT);
    }

    /** Puts a plain value (string, integral or decimal number); anything else is left out. */
    private static void putPlain(Map<String, Object> props, String name, NbtElement value) {
        if (value instanceof NbtString) {
            props.put(name, value.asString());
        } else if (value instanceof NbtNumber) {
            Number n = ((NbtNumber) value).getNumber();
            if (n instanceof Float || n instanceof Double) {
                double d = n.doubleValue();
                props.put(name, d == Math.rint(d) && !Double.isInfinite(d) ? (Object) Long.valueOf((long) d)
                        : BigDecimal.valueOf(d).stripTrailingZeros().toPlainString());
            } else {
                props.put(name, Long.valueOf(n.longValue()));
            }
        }
    }

    /** The identifier written in {@code text}, or null when it is not one. */
    static Identifier identifier(String text) {
        try {
            return new Identifier(text);
        } catch (RuntimeException notAnIdentifier) {
            return null;
        }
    }
}
