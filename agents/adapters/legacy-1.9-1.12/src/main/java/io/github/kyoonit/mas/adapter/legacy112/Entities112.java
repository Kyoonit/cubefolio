package io.github.kyoonit.mas.adapter.legacy112;

import io.github.kyoonit.mas.catalog.DiscoveredValue;
import io.github.kyoonit.mas.catalog.EntityCatalog;
import io.github.kyoonit.mas.catalog.VariantValueSource;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import net.minecraft.entity.Entities;
import net.minecraft.entity.Entity;
import net.minecraft.entity.decoration.PaintingEntity;
import net.minecraft.entity.living.mob.MobCategory;
import net.minecraft.item.DyeColor;
import net.minecraft.resource.Identifier;

/**
 * The entity types of Minecraft 1.12.2 as its entity registry ({@code Entities.REGISTRY}, keyed by
 * {@code Identifier} since 1.11) holds them (wave 04, section 6.1; wave 05).
 *
 * <ul>
 * <li>Types: {@code Entities.getKeys()}, the set the game's {@code /summon} completes from: every
 * registered type (the registry refuses abstract classes and classes without a {@code (World)}
 * constructor), plus {@code minecraft:lightning_bolt}, which the game creates only by its
 * constructor (weather, {@code /summon}). The player is not in it. Order: the numeric id of the
 * registration, then the lightning bolt.</li>
 * <li>Identifier: the registry's own identifier ({@code minecraft:zombie_pigman},
 * {@code minecraft:villager_golem}), not the lower-cased registered name of 1.8 (D-48).</li>
 * <li>Name: the game's {@code entity.<name>.name} text, {@code <name>} being the type's old
 * registered name ({@code Entities.getName}: {@code PigZombie}, {@code VillagerGolem}).</li>
 * <li>{@code spawnable}: the game's spawn egg table ({@code Entities.SPAWN_EGG_DATA}) holds the
 * identifier.</li>
 * <li>Game group: the creature type of the spawn lists ({@code MobCategory}) the class belongs to;
 * the catalog's explicit table always wins.</li>
 * </ul>
 */
final class Entities112 {
    static final String LIGHTNING = "minecraft:lightning_bolt";
    /** Name of the lightning bolt's translation key, which the registry does not hold. */
    private static final String LIGHTNING_NAME = "LightningBolt";
    private static final String CATALOG = "/catalog/entities.json";

    private static volatile EntityCatalog catalog;

    private Entities112() {
    }

    /** The creatable types, as identifiers, in the game's registration order. */
    static List<String> keys() {
        List<Identifier> keys = new ArrayList<Identifier>(Entities.getKeys());
        Collections.sort(keys, new Comparator<Identifier>() {
            @Override
            public int compare(Identifier a, Identifier b) {
                int ia = numericId(a);
                int ib = numericId(b);
                return ia != ib ? (ia < ib ? -1 : 1) : a.toString().compareTo(b.toString());
            }
        });
        List<String> ids = new ArrayList<String>();
        for (Identifier key : keys) {
            ids.add(key.toString());
        }
        return ids;
    }

    private static int numericId(Identifier key) {
        Class<? extends Entity> type = Entities.REGISTRY.get(key);
        int id = type == null ? -1 : Entities.REGISTRY.getId(type);
        return id < 0 ? Integer.MAX_VALUE : id;
    }

    /** Whether the game can create the identifier ({@link #keys}). */
    static boolean known(String id) {
        return Entities.getKeys().contains(new Identifier(id));
    }

    /** The class the registry holds for the identifier, or null (the lightning bolt). */
    static Class<? extends Entity> type(String id) {
        return Entities.REGISTRY.get(new Identifier(id));
    }

    /** The translation key of the type's name. */
    static String translationKey(String id) {
        String name = LIGHTNING.equals(id) ? LIGHTNING_NAME : Entities.getName(new Identifier(id));
        return "entity." + (name == null ? id : name) + ".name";
    }

    static boolean spawnable(String id) {
        return Entities.SPAWN_EGG_DATA.containsKey(new Identifier(id));
    }

    /** The group the game's creature type gives, or null for a type outside the spawn lists. */
    static String gameGroup(String id) {
        Class<?> type = type(id);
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
        InputStream in = Entities112.class.getResourceAsStream(CATALOG);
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
     * The variant values 1.12.2 exposes in its own enumerations: {@code dye_color} (the 16 colours of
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
                for (PaintingEntity.Motive motive : PaintingEntity.Motive.values()) {
                    values.add(new DiscoveredValue(motive.name, motive.name.toLowerCase(Locale.ROOT)));
                }
            } else {
                throw new IllegalArgumentException("the 1.12.2 agent knows no variant source " + source);
            }
            return values;
        }
    };
}
