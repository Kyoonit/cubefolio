package io.github.kyoonit.mas.adapter.fabric116.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeSet;
import net.minecraft.core.Registry;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.NumericTag;
import net.minecraft.nbt.StringTag;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.effect.MobEffect;

/**
 * What distinguishes a creative stack from the other stacks of its item, read from its tag (NBT,
 * Minecraft 1.16.5 has no item components), for readable variant keys: one property, whose value is
 * a game identifier where possible, with the names the 1.20.1 and 26.x agents give the same
 * variants so that every era keys them alike.
 *
 * <ul>
 * <li>{@code Potion} → {@code potion} (potions, splash and lingering potions, tipped arrows);</li>
 * <li>{@code StoredEnchantments} or {@code Enchantments} with one enchantment → {@code enchantment}
 * and {@code level};</li>
 * <li>{@code Fireworks.Flight} → {@code flight_duration};</li>
 * <li>{@code BlockStateTag} → its properties;</li>
 * <li>{@code Effects} of a suspicious stew → {@code effect} (effect ids joined by {@code +});</li>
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
        for (String key : new TreeSet<>(tag.getAllKeys())) {
            Tag value = tag.get(key);
            switch (key) {
                case "Potion":
                    putPlain(props, "potion", value);
                    break;
                case "StoredEnchantments":
                case "Enchantments":
                    enchantments(value, props);
                    break;
                case "Fireworks":
                    if (value instanceof CompoundTag) {
                        putPlain(props, "flight_duration", ((CompoundTag) value).get("Flight"));
                    }
                    break;
                case "BlockStateTag":
                    if (value instanceof CompoundTag) {
                        CompoundTag state = (CompoundTag) value;
                        for (String property : new TreeSet<>(state.getAllKeys())) {
                            putPlain(props, property, state.get(property));
                        }
                    }
                    break;
                case "Effects":
                    stewEffects(value, props);
                    break;
                case "display":
                    if (value instanceof CompoundTag) {
                        name(((CompoundTag) value).get("Name"), props);
                    }
                    break;
                case "HideFlags":
                case "Damage":
                case "RepairCost":
                    break;
                default:
                    putPlain(props, snakeCase(key), value);
                    break;
            }
        }
        return props;
    }

    private static void enchantments(Tag value, Map<String, Object> props) {
        if (!(value instanceof ListTag)) {
            return;
        }
        ListTag list = (ListTag) value;
        if (list.size() != 1 || !(list.get(0) instanceof CompoundTag)) {
            return;
        }
        CompoundTag only = (CompoundTag) list.get(0);
        Tag id = only.get("id");
        if (id instanceof StringTag) {
            ResourceLocation location = ResourceLocation.tryParse(id.getAsString());
            props.put("enchantment", location == null ? id.getAsString() : location.toString());
            putPlain(props, "level", only.get("lvl"));
        }
    }

    private static void stewEffects(Tag value, Map<String, Object> props) {
        if (!(value instanceof ListTag)) {
            return;
        }
        List<String> ids = new ArrayList<>();
        for (Tag effect : (ListTag) value) {
            if (!(effect instanceof CompoundTag)) {
                continue;
            }
            Tag number = ((CompoundTag) effect).get("EffectId");
            if (number instanceof NumericTag) {
                int effectId = ((NumericTag) number).getAsInt();
                MobEffect mobEffect = MobEffect.byId(effectId);
                ResourceLocation key = mobEffect == null ? null : Registry.MOB_EFFECT.getKey(mobEffect);
                ids.add(key == null ? Integer.toString(effectId) : key.toString());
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
            JsonElement json = new JsonParser().parse(value.getAsString());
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
        } else if (value instanceof NumericTag) {
            Number n = ((NumericTag) value).getAsNumber();
            if (n instanceof Float || n instanceof Double) {
                double d = n.doubleValue();
                props.put(name, d == Math.rint(d) && !Double.isInfinite(d) ? (Object) Long.valueOf((long) d)
                        : BigDecimal.valueOf(d).stripTrailingZeros().toPlainString());
            } else {
                props.put(name, Long.valueOf(n.longValue()));
            }
        }
    }
}
