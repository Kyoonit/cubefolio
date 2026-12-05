package io.github.kyoonit.mas.adapter.legacy112;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import net.minecraft.block.Block;
import net.minecraft.block.Blocks;
import net.minecraft.block.ShulkerBoxBlock;
import net.minecraft.block.entity.BannerBlockEntity;
import net.minecraft.block.entity.BedBlockEntity;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.entity.ShulkerBoxBlockEntity;
import net.minecraft.client.Minecraft;
import net.minecraft.entity.Entities;
import net.minecraft.entity.Entity;
import net.minecraft.item.CreativeModeTab;
import net.minecraft.item.EnchantedBookItem;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.Items;
import net.minecraft.item.SpawnEggItem;
import net.minecraft.nbt.NbtList;
import net.minecraft.resource.Identifier;
import net.minecraft.util.DefaultedList;
import net.minecraft.world.GameMode;
import net.minecraft.world.World;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * The calls of Minecraft 1.12.2 that differ in the other versions of the family (source variant
 * {@code mc112}, D-57; the others are {@code src/mc111}, {@code src/mc110} and {@code src/mc109}).
 * Each method is the very call the shared code made before the variants existed (wave 05).
 */
final class GameCalls {
    /** The game version these sources are compiled for, named in failure messages. */
    static final String VERSION = "1.12.2";
    /** The lightning bolt, which the registry does not hold: the game creates it by its constructor. */
    static final String LIGHTNING = "minecraft:lightning_bolt";
    /** The name of the lightning bolt's translation key. */
    private static final String LIGHTNING_NAME = "LightningBolt";
    /** Whether a bed is drawn by its block entity, which holds its colour (since 1.12). */
    static final boolean BED_HAS_BLOCK_ENTITY = true;
    /**
     * Whether an item entity without an item draws a stand-in (before 1.11 {@code ItemEntity.getItem}
     * logs "has no item?!" and answers stone; since 1.11 the empty stack draws nothing).
     */
    static final boolean EMPTY_ITEM_ENTITY_DRAWS_STONE = false;
    /** Whether the game has the {@code doWeatherCycle} rule (since 1.11). */
    static final boolean WEATHER_CYCLE_RULE = true;

    private GameCalls() {
    }

    // ---- entities: the namespaced registry of 1.11 and later ------------------------------------

    /** The creatable types as identifiers, in the order of their numeric ids, the lightning bolt last. */
    static List<String> entityIds() {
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

    /** Whether the game can create the identifier. */
    static boolean entityKnown(String id) {
        return Entities.getKeys().contains(new Identifier(id));
    }

    /** The class the registry holds for the identifier, or null (the lightning bolt). */
    static Class<? extends Entity> entityType(String id) {
        return Entities.REGISTRY.get(new Identifier(id));
    }

    /** The type's old registered name ({@code PigZombie}), which its translation key uses, or null. */
    static String entityName(String id) {
        return LIGHTNING.equals(id) ? LIGHTNING_NAME : Entities.getName(new Identifier(id));
    }

    static boolean entitySpawnable(String id) {
        return Entities.SPAWN_EGG_DATA.containsKey(new Identifier(id));
    }

    /** A new entity of the type, not added to the world, or null when the game cannot make it. */
    static Entity createEntity(String id, World world) {
        return Entities.createSilently(entityType(id), world);
    }

    /** The identifier of an entity's type, for messages. */
    static String entityId(Entity entity) {
        return String.valueOf(Entities.getKey(entity));
    }

    /** The number of types the game can create, for the studio report. */
    static int entityCount() {
        return Entities.getKeys().size();
    }

    /** The entity type a spawn egg makes, as an identifier, or null. */
    static String spawnEggEntity(ItemStack stack) {
        Identifier type = SpawnEggItem.readTypeFromNbt(stack);
        return type == null ? null : type.toString();
    }

    // ---- items ---------------------------------------------------------------------------------

    /**
     * The search tab's list, built as {@code CreativeInventoryScreen} builds it in 1.12.2: every
     * registry item adds its stacks for the search tab (an item without a tab adds none; the
     * enchanted book adds every enchantment at every level).
     */
    static List<ItemStack> searchStacks() {
        DefaultedList<ItemStack> list = DefaultedList.ofNull();
        for (Item item : Item.REGISTRY) {
            if (item != null) {
                item.addToCreativeMenu(CreativeModeTab.SEARCH, list);
            }
        }
        return list;
    }

    /** Whether a tab holds no stacks of its own: search, inventory, and the saved hotbars (1.12). */
    static boolean tabWithoutStacks(CreativeModeTab tab) {
        // The saved hotbars hold the player's choices, and their addItems throws.
        return tab == CreativeModeTab.SEARCH || tab == CreativeModeTab.INVENTORY || tab == CreativeModeTab.HOTBAR;
    }

    /** The stacks a creative tab shows. */
    static List<ItemStack> tabStacks(CreativeModeTab tab) {
        DefaultedList<ItemStack> stacks = DefaultedList.ofNull();
        tab.addItems(stacks);
        return stacks;
    }

    /** Whether a stack is no stack at all (null or the empty stack). */
    static boolean isEmpty(ItemStack stack) {
        return stack == null || stack.isEmpty();
    }

    /** The enchantments an enchanted book stores. */
    static NbtList storedEnchantments(ItemStack stack) {
        return EnchantedBookItem.getStoredEnchantments(stack);
    }

    /** Whether a block has no item of its own ({@code Item.byBlock} answers the air item since 1.11). */
    static boolean hasNoItem(Block block) {
        return Item.byBlock(block) == Items.AIR;
    }

    /** Whether a block is one only an operator can place (command blocks, structure blocks, barrier). */
    static boolean operatorBlock(Block block) {
        return block == Blocks.COMMAND_BLOCK || block == Blocks.REPEATING_COMMAND_BLOCK
                || block == Blocks.CHAIN_COMMAND_BLOCK || block == Blocks.STRUCTURE_BLOCK
                || block == Blocks.STRUCTURE_VOID || block == Blocks.BARRIER;
    }

    // ---- blocks --------------------------------------------------------------------------------

    static boolean isShulkerBox(Block block) {
        return block instanceof ShulkerBoxBlock;
    }

    /**
     * The bed's block entity, whose block and metadata are the target's. Its colour is the block
     * entity's (red by default); with a world the renderer draws the one half (head or foot) and the
     * facing the metadata gives. The captured locals must not be named {@code block} (see
     * {@code LegacyRenderBackend.fixedBlockEntity}).
     */
    static BlockEntity bedBlockEntity(final Block targetBlock, final int targetMeta) {
        BedBlockEntity bed = new BedBlockEntity() {
            @Override
            public Block getBlock() {
                return targetBlock;
            }

            @Override
            public int getBlockMetadata() {
                return targetMeta;
            }
        };
        bed.setWorld(Minecraft.getInstance().world);
        return bed;
    }

    /** The shulker box's block entity: its colour is its block's; without a world it opens upwards. */
    static BlockEntity shulkerBoxBlockEntity(final Block targetBlock, final int targetMeta) {
        return new ShulkerBoxBlockEntity() {
            @Override
            public Block getBlock() {
                return targetBlock;
            }

            @Override
            public int getBlockMetadata() {
                return targetMeta;
            }
        };
    }

    /** Loads a banner block entity's colour and patterns from a banner item, as the game does. */
    static void loadBanner(BannerBlockEntity banner, ItemStack stack) {
        banner.set(stack, false);
    }

    // ---- world ---------------------------------------------------------------------------------

    /** The settings of a new flat creative world: seed 0, no structures, not hardcore. */
    static WorldSettings creativeFlatWorld() {
        return new WorldSettings(0L, GameMode.CREATIVE, false, false, WorldGeneratorType.FLAT);
    }
}
