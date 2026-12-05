package io.github.kyoonit.mas.adapter.legacy114;

import java.util.ArrayList;
import java.util.List;
import net.minecraft.block.Block;
import net.minecraft.entity.EntityType;
import net.minecraft.entity.living.effect.StatusEffect;
import net.minecraft.item.Item;
import net.minecraft.resource.Identifier;
import net.minecraft.text.Text;
import net.minecraft.util.registry.Registry;

/**
 * The game's registries in 1.13.1 and 1.13.2 (D-57): the static registries of {@code Registry}
 * ({@code Registry.ITEM}, {@code Registry.BLOCK}...), which 1.13.1 added. They iterate raw Objects
 * (their IdObjectIterable has no type parameter), and {@code get(Identifier)} is their plain lookup:
 * {@code getOrDefault} throws on a registry without a default, such as the entity types.
 */
final class GameRegistries {
    private GameRegistries() {
    }

    /** Every item, in the game's registration order. */
    static List<Item> items() {
        return entries(Registry.ITEM);
    }

    /** Every block, in the game's registration order. */
    static List<Block> blocks() {
        return entries(Registry.BLOCK);
    }

    /** Every entity type, in the game's registration order. */
    static List<EntityType<?>> entityTypes() {
        return entries(Registry.ENTITY_TYPE);
    }

    static Identifier itemId(Item item) {
        return Registry.ITEM.getKey(item);
    }

    static Identifier blockId(Block block) {
        return Registry.BLOCK.getKey(block);
    }

    static Identifier statusEffectId(StatusEffect effect) {
        return Registry.STATUS_EFFECT.getKey(effect);
    }

    /** The registered item of that key, or null (never the registry's default item). */
    static Item item(Identifier key) {
        return Registry.ITEM.containsKey(key) ? Registry.ITEM.get(key) : null;
    }

    /** The registered block of that key, or null (never the registry's default block). */
    static Block block(Identifier key) {
        return Registry.BLOCK.containsKey(key) ? Registry.BLOCK.get(key) : null;
    }

    /** The registered entity type of that key, or null. */
    static EntityType<?> entityType(Identifier key) {
        return Registry.ENTITY_TYPE.containsKey(key) ? Registry.ENTITY_TYPE.get(key) : null;
    }

    static int itemCount() {
        return Registry.ITEM.keySet().size();
    }

    static int blockCount() {
        return Registry.BLOCK.keySet().size();
    }

    static int entityTypeCount() {
        return Registry.ENTITY_TYPE.keySet().size();
    }

    /** The keys of the built-in registry of that name, in registration order, or null when the game has none. */
    static List<Identifier> registryKeys(Identifier registry) {
        if (!Registry.REGISTRY.containsKey(registry)) {
            return null;
        }
        return keys(Registry.REGISTRY.get(registry));
    }

    /** The entity type's name, as the game shows it. */
    static Text entityTypeName(EntityType<?> type) {
        return type.getName();
    }

    @SuppressWarnings("unchecked")
    private static <T> List<T> entries(Registry<T> registry) {
        List<T> entries = new ArrayList<T>();
        for (Object entry : registry) {
            entries.add((T) entry);
        }
        return entries;
    }

    private static <T> List<Identifier> keys(Registry<T> registry) {
        List<Identifier> keys = new ArrayList<Identifier>();
        for (T entry : entries(registry)) {
            keys.add(registry.getKey(entry));
        }
        return keys;
    }
}
