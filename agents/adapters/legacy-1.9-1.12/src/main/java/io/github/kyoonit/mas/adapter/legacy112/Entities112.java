package io.github.kyoonit.mas.adapter.legacy112;

import io.github.kyoonit.mas.catalog.DiscoveredValue;
import io.github.kyoonit.mas.catalog.EntityCatalog;
import io.github.kyoonit.mas.catalog.VariantValueSource;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import net.minecraft.entity.Entity;
import net.minecraft.entity.decoration.PaintingEntity;
import net.minecraft.entity.living.mob.MobCategory;
import net.minecraft.item.DyeColor;

/**
 * The entity types of the game as its entity list holds them (wave 04, section 6.1; wave 05; the
 * calls that differ between versions are in {@code GameCalls}, one per source variant, wave U5).
 *
 * <ul>
 * <li>Types: {@code Entities.getKeys()}, the set the game's {@code /summon} completes from: every
 * registered type (the registry refuses abstract classes and classes without a {@code (World)}
 * constructor), plus the lightning bolt, which the game creates only by its constructor (weather,
 * {@code /summon}). The player is not in it. Order: the numeric id of the registration, then the
 * lightning bolt.</li>
 * <li>Identifier: since 1.11, the registry's own identifier ({@code minecraft:zombie_pigman},
 * {@code minecraft:villager_golem}), not the lower-cased registered name of 1.8 (D-48); before 1.11,
 * which has no namespaced identifiers, {@code minecraft:} and the registered name in lower case, as
 * in 1.8 ({@code PigZombie} → {@code minecraft:pigzombie}).</li>
 * <li>Name: the game's {@code entity.<name>.name} text, {@code <name>} being the type's registered
 * name ({@code PigZombie}, {@code VillagerGolem}).</li>
 * <li>{@code spawnable}: the game's spawn egg table ({@code Entities.SPAWN_EGG_DATA}) holds the
 * type.</li>
 * <li>Game group: the creature type of the spawn lists ({@code MobCategory}) the class belongs to;
 * the catalog's explicit table always wins.</li>
 * </ul>
 */
final class Entities112 {
    static final String LIGHTNING = GameCalls.LIGHTNING;
    private static final String CATALOG = "/catalog/entities.json";

    private static volatile EntityCatalog catalog;

    private Entities112() {
    }

    /** The creatable types, as identifiers, in the game's registration order. */
    static List<String> keys() {
        return GameCalls.entityIds();
    }

    /** Whether the game can create the identifier ({@link #keys}). */
    static boolean known(String id) {
        return GameCalls.entityKnown(id);
    }

    /** The class the game holds for the identifier, or null (the lightning bolt). */
    static Class<? extends Entity> type(String id) {
        return GameCalls.entityType(id);
    }

    /** The translation key of the type's name. */
    static String translationKey(String id) {
        String name = GameCalls.entityName(id);
        return "entity." + (name == null ? id : name) + ".name";
    }

    static boolean spawnable(String id) {
        return GameCalls.entitySpawnable(id);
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
     * The variant values the game exposes in its own enumerations: {@code dye_color} (the 16 colours of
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
                throw new IllegalArgumentException("the " + GameCalls.VERSION + " agent knows no variant source "
                        + source);
            }
            return values;
        }
    };
}
