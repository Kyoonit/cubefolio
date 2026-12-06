package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.catalog.EntityCatalog;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.entity.EntityType;
import net.minecraft.item.SpawnEggItem;
import net.minecraft.resource.Identifier;

/**
 * The entity types of Minecraft 1.13 and 1.14 as the game's entity registry (which holds every
 * type since 1.13, the lightning bolt included; {@link GameRegistries}) gives them.
 *
 * <ul>
 * <li>Types: every registered type in registration order, but the player (the game creates it from
 * a connection and a profile, never from the registry).</li>
 * <li>Name: the game's {@code entity.minecraft.<path>} text ({@code EntityType.getName}).</li>
 * <li>{@code spawnable}: the game has a spawn egg for the type ({@code SpawnEggItem.byType}).</li>
 * <li>Game group: the type's spawn category ({@link GameCalls#gameGroup}); the catalog's explicit
 * table always wins.</li>
 * </ul>
 */
final class Entities114 {
    static final String PLAYER = "minecraft:player";
    static final String LIGHTNING = "minecraft:lightning_bolt";
    private static final String CATALOG = "/catalog/entities.json";

    private static volatile EntityCatalog catalog;

    private Entities114() {
    }

    /** The types a portrait can be made of, in the game's registration order. */
    static List<EntityType<?>> types() {
        List<EntityType<?>> types = new ArrayList<EntityType<?>>();
        for (EntityType<?> type : GameRegistries.entityTypes()) {
            if (!PLAYER.equals(id(type))) {
                types.add(type);
            }
        }
        return types;
    }

    static String id(EntityType<?> type) {
        Identifier key = EntityType.getKey(type);
        if (key == null) {
            throw new IllegalStateException("an entity type has no registry name: " + type);
        }
        return key.toString();
    }

    /** The registered type of that identifier, or null (never the registry's default type). */
    static EntityType<?> type(String id) {
        Identifier key = VariantProps.identifier(id);
        return key == null ? null : GameRegistries.entityType(key);
    }

    static boolean spawnable(EntityType<?> type) {
        return SpawnEggItem.byType(type) != null;
    }

    /** The family's catalog of this version (source variant), read once from the agent jar. */
    static EntityCatalog catalog() {
        EntityCatalog loaded = catalog;
        if (loaded != null) {
            return loaded;
        }
        InputStream in = Entities114.class.getResourceAsStream(CATALOG);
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
}
