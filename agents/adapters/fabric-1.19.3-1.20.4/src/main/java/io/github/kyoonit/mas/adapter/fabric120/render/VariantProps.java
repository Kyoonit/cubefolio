package io.github.kyoonit.mas.adapter.fabric120.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NumericTag;
import net.minecraft.nbt.StringTag;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.effect.MobEffect;

/**
 * What distinguishes a creative stack from the other stacks of its item, read from its tag (NBT,
 * Minecraft 1.19.3 to 1.20.4 has no item components yet), for readable variant keys: one property, whose
 * value is a game identifier where possible, with the names the 26.x agent gives the same variants
 * so that both eras key them alike.
 *
 * <ul>
 * <li>{@code Potion} → {@code potion} (potions, splash and lingering potions, tipped arrows);</li>
 * <li>{@code StoredEnchantments} or {@code Enchantments} with one enchantment → {@code enchantment}
 * and {@code level};</li>
 * <li>{@code instrument} → {@code instrument}; {@code Fireworks.Flight} → {@code flight_duration};
 * {@code EntityTag.variant} → {@code painting};</li>
 * <li>{@code BlockStateTag} → its properties (light level);</li>
 * <li>{@code Effects} (up to 1.20.1) or {@code effects} (from 1.20.2) of a suspicious stew →
 * {@code effect} (effect ids joined by {@code +});</li>
 * <li>{@code display.Name} given by a translation key → {@code name}, the last part of the key
 * (ominous banner);</li>
 * <li>any other top-level plain value → that value, named after its key in snake case, but
 * {@code HideFlags}, {@code Damage} and {@code RepairCost}, which only change how a stack shows or
 * wears.</li>
 * </ul>
 *
 * Anything else adds nothing: agents/common then tells equal candidates apart with a fingerprint of
 * the stack's data (catalog.VariantKeys).
 */
final class VariantProps {
    private VariantProps() {
    }

    static Map<String, Object> of(CompoundTag tag) {
        Map<String, Object> props = new LinkedHashMap<>();
        if (tag == null) {
            return props;
        }
        for (String key : new java.util.TreeSet<>(tag.getAllKeys())) {
            Tag value = tag.get(key);
            switch (key) {
                case "Potion" -> putPlain(props, "potion", value);
                case "StoredEnchantments", "Enchantments" -> enchantments(value, props);
                case "instrument" -> putPlain(props, "instrument", value);
                case "Fireworks" -> {
                    if (value instanceof CompoundTag fireworks) {
                        putPlain(props, "flight_duration", fireworks.get("Flight"));
                    }
                }
                case "EntityTag" -> {
                    if (value instanceof CompoundTag entity) {
                        putPlain(props, "painting", entity.get("variant"));
                    }
                }
                case "BlockStateTag" -> {
                    if (value instanceof CompoundTag state) {
                        for (String property : new java.util.TreeSet<>(state.getAllKeys())) {
                            putPlain(props, property, state.get(property));
                        }
                    }
                }
                case "Effects", "effects" -> stewEffects(value, props);
                case "display" -> {
                    if (value instanceof CompoundTag display) {
                        name(display.get("Name"), props);
                    }
                }
                case "HideFlags", "Damage", "RepairCost" -> {
                }
                default -> putPlain(props, snakeCase(key), value);
            }
        }
        return props;
    }

    private static void enchantments(Tag value, Map<String, Object> props) {
        if (!(value instanceof ListTag list) || list.size() != 1 || !(list.get(0) instanceof CompoundTag only)) {
            return;
        }
        Tag id = only.get("id");
        if (id instanceof StringTag) {
            ResourceLocation location = ResourceLocation.tryParse(id.getAsString());
            props.put("enchantment", location == null ? id.getAsString() : location.toString());
            putPlain(props, "level", only.get("lvl"));
        }
    }

    /**
     * Up to 1.20.1 a stew saves {@code Effects: [{EffectId: <number>}]}, the effect's number in the
     * effect registry ({@code MobEffect.byId} reads it there); from 1.20.2 it saves
     * {@code effects: [{id: "<identifier>"}]}. Both give the same key, the effect's identifier.
     */
    private static void stewEffects(Tag value, Map<String, Object> props) {
        if (!(value instanceof ListTag list)) {
            return;
        }
        List<String> ids = new ArrayList<>();
        for (Tag effect : list) {
            if (effect instanceof CompoundTag compound && compound.get("EffectId") instanceof NumericTag number) {
                MobEffect mobEffect = BuiltInRegistries.MOB_EFFECT.byId(number.getAsInt());
                ResourceLocation key = mobEffect == null ? null : BuiltInRegistries.MOB_EFFECT.getKey(mobEffect);
                ids.add(key == null ? Integer.toString(number.getAsInt()) : key.toString());
            } else if (effect instanceof CompoundTag compound && compound.get("id") instanceof StringTag id) {
                ResourceLocation location = ResourceLocation.tryParse(id.getAsString());
                ids.add(location == null ? id.getAsString() : location.toString());
            }
        }
        if (!ids.isEmpty()) {
            props.put("effect", String.join("+", ids));
        }
    }

    /** {@code display.Name} is a JSON text component; its translation key names the variant. */
    private static void name(Tag value, Map<String, Object> props) {
        if (!(value instanceof StringTag)) {
            return;
        }
        String key = null;
        try {
            JsonElement json = JsonParser.parseString(value.getAsString());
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
    private static void putPlain(Map<String, Object> props, String name, Tag value) {
        if (value instanceof StringTag) {
            props.put(name, value.getAsString());
        } else if (value instanceof NumericTag number) {
            Number n = number.getAsNumber();
            if (n instanceof Float || n instanceof Double) {
                double d = n.doubleValue();
                props.put(name, d == Math.rint(d) && !Double.isInfinite(d) ? (Object) (long) d
                        : java.math.BigDecimal.valueOf(d).stripTrailingZeros().toPlainString());
            } else {
                props.put(name, n.longValue());
            }
        }
    }
}
