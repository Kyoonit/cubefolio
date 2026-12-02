package io.github.kyoonit.mas.adapter.legacy18;

import io.github.kyoonit.mas.catalog.DiscoveredValue;
import io.github.kyoonit.mas.catalog.EntityCatalog;
import io.github.kyoonit.mas.catalog.VariantValueSource;
import java.io.IOException;
import java.io.InputStream;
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
import net.minecraft.item.DyeColor;

/**
 * The entity types of Minecraft 1.8 as its entity list ({@code Entities}, the game's
 * {@code EntityList}) registers them (wave 04, section 6.1).
 *
 * <ul>
 * <li>Types: {@code Entities.getKeys()}, the list the game's {@code /summon} completes from: every
 * registered type whose class is not abstract, plus {@code LightningBolt}, which the game creates
 * only by its constructor (weather, {@code /summon}). The abstract {@code Mob} and {@code Monster}
 * and the player (never registered) are not in it. Order: the numeric id of the registration, then
 * the lightning bolt.</li>
 * <li>Identifier: {@code minecraft:} + the registered name in lower case ({@code PigZombie} →
 * {@code minecraft:pigzombie}): the identifier of the rendered version (VERSION_COMPATIBILITY.md,
 * section 6), lower-cased only because identifiers are {@code [a-z0-9_.-]}.</li>
 * <li>{@code spawnable}: the game's spawn egg table ({@code Entities.SPAWN_EGG_DATA}) lists the
 * type's numeric id.</li>
 * <li>Game group: the creature type of the spawn lists ({@code MobCategory}) the class belongs to;
 * the catalog's explicit table always wins.</li>
 * </ul>
 */
final class Entities18 {
    static final String LIGHTNING = "LightningBolt";
    private static final String NAMESPACE = "minecraft:";
    private static final String CATALOG = "/catalog/entities.json";

    private static volatile EntityCatalog catalog;
    private static volatile Map<String, String> keysById;

    private Entities18() {
    }

    /** The creatable types, in the game's registration order. */
    static List<String> keys() {
        List<String> keys = new ArrayList<String>();
        for (Object key : Entities.getKeys()) {
            keys.add((String) key);
        }
        Collections.sort(keys, new Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                int ia = registered(a) ? Entities.getId(a) : Integer.MAX_VALUE;
                int ib = registered(b) ? Entities.getId(b) : Integer.MAX_VALUE;
                return ia != ib ? (ia < ib ? -1 : 1) : a.compareTo(b);
            }
        });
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

    /**
     * Whether the entity list holds the name. {@code Entities.getId(String)} answers 90 (the pig) for
     * an unknown name, so the name is checked back from the id.
     */
    static boolean registered(String key) {
        int numeric = Entities.getId(key);
        return key.equals(Entities.getKey(numeric));
    }

    static boolean spawnable(String key) {
        return registered(key) && Entities.SPAWN_EGG_DATA.containsKey(Integer.valueOf(Entities.getId(key)));
    }

    /** The group the game's creature type gives, or null for a type outside the spawn lists. */
    static String gameGroup(String key) {
        if (!registered(key)) {
            return null;
        }
        Class<?> type = Entities.getType(Entities.getId(key));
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
        InputStream in = Entities18.class.getResourceAsStream(CATALOG);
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
     * The variant values 1.8 exposes in its own enumerations: {@code dye_color} (the 16 colours of
     * {@code DyeColor}, value = the id a sheep stores in {@code Color}, key = the game's serialized
     * name) and {@code painting_motive} (the motives of {@code PaintingEntity.Motive}, value = the
     * name a painting stores in {@code Motive}, key = that name in lower case).
     */
    static final VariantValueSource VALUES = new VariantValueSource() {
        @Override
        public List<DiscoveredValue> values(String source) {
            List<DiscoveredValue> values = new ArrayList<DiscoveredValue>();
            if ("dye_color".equals(source)) {
                for (DyeColor color : DyeColor.values()) {
                    values.add(new DiscoveredValue(Integer.toString(color.getId()), color.getSerializedName()));
                }
            } else if ("painting_motive".equals(source)) {
                for (PaintingEntity__Motive motive : PaintingEntity__Motive.values()) {
                    values.add(new DiscoveredValue(motive.name, motive.name.toLowerCase(Locale.ROOT)));
                }
            } else {
                throw new IllegalArgumentException("the 1.8 agent knows no variant source " + source);
            }
            return values;
        }
    };
}
