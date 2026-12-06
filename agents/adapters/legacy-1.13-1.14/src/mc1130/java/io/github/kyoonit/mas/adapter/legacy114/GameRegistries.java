package io.github.kyoonit.mas.adapter.legacy114;

import java.util.ArrayList;
import java.util.List;
import net.minecraft.block.Block;
import net.minecraft.entity.EntityType;
import net.minecraft.entity.decoration.Motive;
import net.minecraft.entity.living.effect.StatusEffect;
import net.minecraft.item.Item;
import net.minecraft.resource.Identifier;
import net.minecraft.text.Text;
import net.minecraft.text.TranslatableText;
import net.minecraft.util.registry.IdRegistry;

/**
 * The game's registries in 1.13 (D-57). 1.13 has no static registries yet ({@code Registry.ITEM} and
 * the others came with 1.13.1): each registry is held by its class ({@code Item.REGISTRY},
 * {@code Block.REGISTRY}, {@code EntityType.REGISTRY}...), keyed by identifier, and there is no
 * registry of registries. Its {@code get(Identifier)} is the plain lookup (the block registry gives its
 * default block, air, for an absent key, so every lookup checks the key first).
 */
final class GameRegistries {
    /** The painting motives, the one registry the entity catalog names ({@code minecraft:motive}). */
    private static final Identifier MOTIVE = new Identifier("minecraft", "motive");

    private GameRegistries() {
    }

    /** Every item, in the game's registration order. */
    static List<Item> items() {
        return entries(Item.REGISTRY);
    }

    /** Every block, in the game's registration order. */
    static List<Block> blocks() {
        return entries(Block.REGISTRY);
    }

    /** Every entity type, in the game's registration order. */
    static List<EntityType<?>> entityTypes() {
        return entries(EntityType.REGISTRY);
    }

    static Identifier itemId(Item item) {
        return Item.REGISTRY.getKey(item);
    }

    static Identifier blockId(Block block) {
        return Block.REGISTRY.getKey(block);
    }

    static Identifier statusEffectId(StatusEffect effect) {
        return StatusEffect.REGISTRY.getKey(effect);
    }

    /** The registered item of that key, or null. */
    static Item item(Identifier key) {
        return Item.REGISTRY.containsKey(key) ? Item.REGISTRY.get(key) : null;
    }

    /** The registered block of that key, or null (never the registry's default block). */
    static Block block(Identifier key) {
        return Block.REGISTRY.containsKey(key) ? Block.REGISTRY.get(key) : null;
    }

    /** The registered entity type of that key, or null. */
    static EntityType<?> entityType(Identifier key) {
        return EntityType.REGISTRY.containsKey(key) ? EntityType.REGISTRY.get(key) : null;
    }

    static int itemCount() {
        return Item.REGISTRY.keySet().size();
    }

    static int blockCount() {
        return Block.REGISTRY.keySet().size();
    }

    static int entityTypeCount() {
        return EntityType.REGISTRY.keySet().size();
    }

    /**
     * The keys of the registry of that name, in registration order, or null for a name not listed
     * here: without a registry of registries, the registries the entity catalog of 1.13 names are
     * listed by hand (only the painting motives, {@code Motive.REGISTRY}).
     */
    static List<Identifier> registryKeys(Identifier registry) {
        if (MOTIVE.equals(registry)) {
            return keys(Motive.f_15704435);
        }
        return null;
    }

    /**
     * The entity type's name, as the game shows it: 1.13 builds it where it is shown, from the type's
     * translation key (1.13.1's {@code EntityType.getName} builds the same text).
     */
    static Text entityTypeName(EntityType<?> type) {
        return new TranslatableText(type.getTranslationKey());
    }

    private static <V> List<V> entries(IdRegistry<Identifier, V> registry) {
        List<V> entries = new ArrayList<V>();
        for (V entry : registry) {
            entries.add(entry);
        }
        return entries;
    }

    private static <V> List<Identifier> keys(IdRegistry<Identifier, V> registry) {
        List<Identifier> keys = new ArrayList<Identifier>();
        for (V entry : registry) {
            keys.add(registry.getKey(entry));
        }
        return keys;
    }
}
