package io.github.kyoonit.mas.adapter.legacy17;

import io.github.kyoonit.mas.adapter.legacy17.mixin.EntitiesAccessor;
import io.github.kyoonit.mas.catalog.DiscoveredValue;
import io.github.kyoonit.mas.catalog.EntityCatalog;
import io.github.kyoonit.mas.catalog.VariantValueSource;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Modifier;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import net.minecraft.entity.Entities;
import net.minecraft.entity.decoration.PaintingEntity__Motive;
import net.minecraft.entity.living.mob.MobCategory;
import net.minecraft.item.DyeItem;

/**
 * The entity types of Minecraft 1.7.10 as its entity list ({@code Entities}, the game's
 * {@code EntityList}) registers them, listed by the rule of the 1.8 agent so that both versions name
 * the same things.
 *
 * <ul>
 * <li>Types: every registered type whose class is not abstract, plus {@code LightningBolt}, which the
 * game creates only by its constructor (weather, {@code /summon}). 1.7.10's {@code getKeys()} also
 * holds the abstract {@code Mob} and {@code Monster}, which 1.8's list leaves out: they are left out
 * here too. Order: the numeric id of the registration, then the lightning bolt.</li>
 * <li>Identifier: {@code minecraft:} + the registered name in lower case ({@code PigZombie} →
 * {@code minecraft:pigzombie}), as in 1.8.</li>
 * <li>{@code spawnable}: the game's spawn egg table ({@code Entities.SPAWN_EGG_DATA}) lists the
 * type's numeric id.</li>
 * <li>Game group: the creature type of the spawn lists ({@code MobCategory}) the class belongs to;
 * the catalog's explicit table always wins.</li>
 * </ul>
 */
final class Entities17 {
    static final String LIGHTNING = "LightningBolt";
    private static final String NAMESPACE = "minecraft:";
    private static final String CATALOG = "/catalog/entities.json";

    private static volatile EntityCatalog catalog;
    private static volatile Map<String, String> keysById;

    private Entities17() {
    }

    /** The creatable types, in the game's registration order, then the lightning bolt. */
    static List<String> keys() {
        final Map<String, Integer> ids = EntitiesAccessor.mas$keyToId();
        Map<String, Class<?>> types = EntitiesAccessor.mas$keyToType();
        List<String> keys = new ArrayList<String>();
        for (Object key : Entities.getKeys()) {
            Class<?> type = types.get(key);
            if (type != null && !Modifier.isAbstract(type.getModifiers())) {
                keys.add((String) key);
            }
        }
        Collections.sort(keys, new Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                int ia = ids.get(a).intValue();
                int ib = ids.get(b).intValue();
                return ia != ib ? (ia < ib ? -1 : 1) : a.compareTo(b);
            }
        });
        if (!keys.contains(LIGHTNING)) {
            keys.add(LIGHTNING);
        }
        return keys;
    }

    static String id(String key) {
        return NAMESPACE + key.toLowerCase(Locale.ROOT);
    }

    /** The registered name of an identifier given by {@link #id}, or null. */
    static String key(String id) {
        Map<String, String> map = keysById;
        if (map == null) {
            map = new HashMap<String, String>();
            for (String key : keys()) {
                map.put(id(key), key);
            }
            keysById = map;
        }
        return map.get(id);
    }

    private static Integer numericId(String key) {
        return EntitiesAccessor.mas$keyToId().get(key);
    }

    static boolean spawnable(String key) {
        Integer numeric = numericId(key);
        return numeric != null && Entities.SPAWN_EGG_DATA.containsKey(numeric);
    }

    /** The group the game's creature type gives, or null for a type outside the spawn lists. */
    static String gameGroup(String key) {
        Class<?> type = EntitiesAccessor.mas$keyToType().get(key);
        if (type == null) {
            return null;
        }
        for (MobCategory category : MobCategory.values()) {
            Class<?> categoryType = category.getType();
            if (categoryType.isAssignableFrom(type)) {
                switch (category) {
                    case MONSTER:
                        return "monster";
                    case WATER_CREATURE:
                        return "aquatic";
                    case CREATURE:
                    case AMBIENT:
                        return "animal";
                    default:
                        return null;
                }
            }
        }
        return null;
    }

    /** The family's catalog, read once from the agent jar. */
    static EntityCatalog catalog() {
        EntityCatalog loaded = catalog;
        if (loaded != null) {
            return loaded;
        }
        InputStream in = Entities17.class.getResourceAsStream(CATALOG);
        if (in == null) {
            throw new IllegalStateException("the agent jar lacks " + CATALOG);
        }
        try {
            try {
                loaded = EntityCatalog.load(in);
            } finally {
                in.close();
            }
        } catch (IOException e) {
            throw new IllegalStateException("the entity catalog could not be read: " + e, e);
        }
        catalog = loaded;
        return loaded;
    }

    /**
     * The variant values 1.7.10 exposes: {@code dye_color} (the 16 wool colours: value = the wool
     * metadata a sheep stores in {@code Color}, key = the game's dye colour name of that wool,
     * {@code DyeItem.COLOR_NAMES}, indexed by dye metadata = 15 - wool metadata; the same keys as
     * 1.8's {@code DyeColor}) and {@code painting_motive} (the motives of
     * {@code PaintingEntity.Motive}, value = the name a painting stores in {@code Motive}, key = that
     * name in lower case).
     */
    static final VariantValueSource VALUES = new VariantValueSource() {
        @Override
        public List<DiscoveredValue> values(String source) {
            List<DiscoveredValue> values = new ArrayList<DiscoveredValue>();
            if ("dye_color".equals(source)) {
                for (int wool = 0; wool < 16; wool++) {
                    values.add(new DiscoveredValue(Integer.toString(wool), DyeItem.COLOR_NAMES[15 - wool]));
                }
            } else if ("painting_motive".equals(source)) {
                for (PaintingEntity__Motive motive : PaintingEntity__Motive.values()) {
                    values.add(new DiscoveredValue(motive.name, motive.name.toLowerCase(Locale.ROOT)));
                }
            } else {
                throw new IllegalArgumentException("the 1.7.10 agent knows no variant source " + source);
            }
            return values;
        }
    };
}
