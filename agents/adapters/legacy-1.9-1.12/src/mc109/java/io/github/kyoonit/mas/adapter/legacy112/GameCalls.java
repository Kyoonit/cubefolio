package io.github.kyoonit.mas.adapter.legacy112;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import net.minecraft.block.Block;
import net.minecraft.block.Blocks;
import net.minecraft.block.entity.BannerBlockEntity;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.entity.Entities;
import net.minecraft.entity.Entity;
import net.minecraft.item.CreativeModeTab;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.Items;
import net.minecraft.item.SpawnEggItem;
import net.minecraft.nbt.NbtList;
import net.minecraft.world.World;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * The calls of Minecraft 1.9.4 that differ in the other versions of the family (source variant
 * {@code mc109}, D-57; see {@code src/mc110}, {@code src/mc111} and {@code src/mc112}). As 1.10.2,
 * plus: the game mode is {@code WorldSettings.GameMode} and there is no structure void. What
 * differs from 1.11.2:
 * <ul>
 * <li>Entities: no namespaced registry. The entity list holds registered names ({@code PigZombie},
 * {@code EntityHorse}); the identifier is {@code minecraft:} and the name in lower case, as in 1.8
 * (D-48: {@code minecraft:pigzombie}). Zombie villagers are zombies, wither skeletons are
 * skeletons, donkeys, mules and the undead horses are horses (the catalog's variants
 * of {@code src/mc109/resources}); no husk, stray or polar bear (1.10).</li>
 * <li>Items: no empty stack (an absent stack is null), lists instead of {@code DefaultedList},
 * {@code Item.byBlock} answers null for a block without an item, the spawn egg names its entity by
 * its registered name.</li>
 * <li>Blocks: no shulker box, no bed block entity, {@code BannerBlockEntity.set(ItemStack)}.</li>
 * <li>World: no {@code doWeatherCycle} rule (1.11).</li>
 * </ul>
 */
final class GameCalls {
    /** The game version these sources are compiled for, named in failure messages. */
    static final String VERSION = "1.9.4";
    /** The lightning bolt ({@code LightningBolt}, which the game creates only by its constructor). */
    static final String LIGHTNING = "minecraft:lightningbolt";
    /** Whether a bed is drawn by its block entity, which holds its colour (since 1.12). */
    static final boolean BED_HAS_BLOCK_ENTITY = false;
    /**
     * Whether an item entity without an item draws a stand-in (before 1.11 {@code ItemEntity.getItem}
     * logs "has no item?!" and answers stone; since 1.11 the empty stack draws nothing).
     */
    static final boolean EMPTY_ITEM_ENTITY_DRAWS_STONE = true;
    /** Whether the game has the {@code doWeatherCycle} rule (since 1.11). */
    static final boolean WEATHER_CYCLE_RULE = false;

    private static final String NAMESPACE = "minecraft:";
    private static volatile Map<String, String> namesById;

    private GameCalls() {
    }

    // ---- entities: the registered names of the entity list ------------------------------------

    private static String id(String name) {
        return NAMESPACE + name.toLowerCase(Locale.ROOT);
    }

    /** The registered names the entity list knows ({@code /summon}'s list, lightning bolt included). */
    private static List<String> names() {
        List<String> names = new ArrayList<String>();
        for (Object name : Entities.getKeys()) {
            names.add((String) name);
        }
        return names;
    }

    /**
     * Whether the entity list registers the name. {@code Entities.getId(String)} answers 90 (the pig)
     * for an unknown name, so the name is checked back from the id.
     */
    private static boolean registered(String name) {
        Class<? extends Entity> type = Entities.getType(Entities.getId(name));
        return type != null && name.equals(Entities.getId(type));
    }

    /** The registered name of an identifier, or null. */
    private static String name(String id) {
        Map<String, String> map = namesById;
        if (map == null) {
            map = new HashMap<String, String>();
            for (String name : names()) {
                map.put(id(name), name);
            }
            namesById = map;
        }
        return map.get(id);
    }

    /** The creatable types as identifiers, in the order of their numeric ids, the lightning bolt last. */
    static List<String> entityIds() {
        List<String> names = names();
        Collections.sort(names, new Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                int ia = registered(a) ? Entities.getId(a) : Integer.MAX_VALUE;
                int ib = registered(b) ? Entities.getId(b) : Integer.MAX_VALUE;
                return ia != ib ? (ia < ib ? -1 : 1) : a.compareTo(b);
            }
        });
        List<String> ids = new ArrayList<String>();
        for (String name : names) {
            ids.add(id(name));
        }
        return ids;
    }

    /** Whether the game can create the identifier. */
    static boolean entityKnown(String id) {
        return name(id) != null;
    }

    /** The class the entity list holds for the identifier, or null (the lightning bolt). */
    static Class<? extends Entity> entityType(String id) {
        String name = name(id);
        return name == null || !registered(name) ? null : Entities.getType(Entities.getId(name));
    }

    /** The type's registered name ({@code PigZombie}), which its translation key uses, or null. */
    static String entityName(String id) {
        return name(id);
    }

    static boolean entitySpawnable(String id) {
        String name = name(id);
        return name != null && Entities.SPAWN_EGG_DATA.containsKey(name);
    }

    /** A new entity of the type, not added to the world, or null when the game cannot make it. */
    static Entity createEntity(String id, World world) {
        String name = name(id);
        return name == null ? null : Entities.createSilently(name, world);
    }

    /** The identifier of an entity's type, for messages. */
    static String entityId(Entity entity) {
        String name = Entities.getKey(entity);
        return name == null ? String.valueOf(entity) : id(name);
    }

    /** The number of types the game can create, for the studio report. */
    static int entityCount() {
        return Entities.getKeys().size();
    }

    /** The entity type a spawn egg makes, as an identifier, or null. */
    static String spawnEggEntity(ItemStack stack) {
        String name = SpawnEggItem.readTypeFromNbt(stack);
        return name == null ? null : id(name);
    }

    // ---- items ---------------------------------------------------------------------------------

    /**
     * The search tab's list, built as {@code CreativeInventoryScreen.search} builds it in 1.9.4:
     * every registry item that has a creative tab adds its stacks ({@code addToCreativeMenu(item,
     * null, list)}), then the enchanted book adds every enchantment that has a category, at every
     * level.
     */
    static List<ItemStack> searchStacks() {
        List<ItemStack> list = new ArrayList<ItemStack>();
        for (Item item : Item.REGISTRY) {
            if (item != null && item.getCreativeModeTab() != null) {
                item.addToCreativeMenu(item, null, list);
            }
        }
        for (Enchantment enchantment : Enchantment.REGISTRY) {
            if (enchantment != null && enchantment.category != null) {
                Items.ENCHANTED_BOOK.addToCreativeMenu(enchantment, list);
            }
        }
        return list;
    }

    /** Whether a tab holds no stacks of its own: search and inventory (no saved hotbars before 1.12). */
    static boolean tabWithoutStacks(CreativeModeTab tab) {
        return tab == CreativeModeTab.SEARCH || tab == CreativeModeTab.INVENTORY;
    }

    /** The stacks a creative tab shows. */
    static List<ItemStack> tabStacks(CreativeModeTab tab) {
        List<ItemStack> stacks = new ArrayList<ItemStack>();
        tab.addItems(stacks);
        return stacks;
    }

    /** Whether a stack is no stack at all: before 1.11 an absent stack is null. */
    static boolean isEmpty(ItemStack stack) {
        return stack == null || stack.getItem() == null;
    }

    /** The enchantments an enchanted book stores (an instance method of the item before 1.12). */
    static NbtList storedEnchantments(ItemStack stack) {
        return Items.ENCHANTED_BOOK.getStoredEnchantments(stack);
    }

    /** Whether a block has no item of its own ({@code Item.byBlock} answers null before 1.11). */
    static boolean hasNoItem(Block block) {
        return Item.byBlock(block) == null;
    }

    /** Whether a block is one only an operator can place (command blocks, structure block, barrier). */
    static boolean operatorBlock(Block block) {
        return block == Blocks.COMMAND_BLOCK || block == Blocks.REPEATING_COMMAND_BLOCK
                || block == Blocks.CHAIN_COMMAND_BLOCK || block == Blocks.STRUCTURE_BLOCK
                || block == Blocks.BARRIER;
    }

    // ---- blocks --------------------------------------------------------------------------------

    /** No shulker box before 1.11. */
    static boolean isShulkerBox(Block block) {
        return false;
    }

    /** Never called: before 1.12 a bed has no block entity ({@link #BED_HAS_BLOCK_ENTITY}). */
    static BlockEntity bedBlockEntity(Block targetBlock, int targetMeta) {
        throw new IllegalStateException("a bed has no block entity in " + VERSION);
    }

    /** Never called: no shulker box before 1.11 ({@link #isShulkerBox}). */
    static BlockEntity shulkerBoxBlockEntity(Block targetBlock, int targetMeta) {
        throw new IllegalStateException("there is no shulker box in " + VERSION);
    }

    /** Loads a banner block entity's colour and patterns from a banner item, as the game does. */
    static void loadBanner(BannerBlockEntity banner, ItemStack stack) {
        banner.set(stack);
    }

    // ---- world ---------------------------------------------------------------------------------

    /** The settings of a new flat creative world: seed 0, no structures, not hardcore. */
    static WorldSettings creativeFlatWorld() {
        return new WorldSettings(0L, WorldSettings.GameMode.CREATIVE, false, false, WorldGeneratorType.FLAT);
    }
}
