package io.github.kyoonit.mas.adapter.legacy17;

import com.google.gson.JsonObject;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.catalog.EntityEntries;
import io.github.kyoonit.mas.catalog.EntityTypeFacts;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.minecraft.block.AbstractLeavesBlock;
import net.minecraft.block.Block;
import net.minecraft.block.Blocks;
import net.minecraft.block.CactusBlock;
import net.minecraft.block.CocoaBlock;
import net.minecraft.block.LiquidBlock;
import net.minecraft.block.PlantBlock;
import net.minecraft.block.SugarCaneBlock;
import net.minecraft.block.VineBlock;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.BlockRenderer;
import net.minecraft.client.render.texture.Sprite;
import net.minecraft.locale.I18n;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.item.ArmorItem;
import net.minecraft.item.BlockItem;
import net.minecraft.item.CreativeModeTab;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.Items;
import net.minecraft.item.SkullItem;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtElement;
import net.minecraft.nbt.NbtList;
import net.minecraft.nbt.SnbtParser;

/**
 * The entries of Minecraft 1.7.10, listed by the rules of the 1.8 agent so that both versions name
 * the same things (VERSION_COMPATIBILITY.md, section 6).
 *
 * <ul>
 * <li>Items: the creative search tab's list, built as {@code CreativeInventoryScreen.search} builds
 * it (every item of a tab, then one enchanted book per enchantment and level), then the stacks
 * only a tab holds, then one stack (meta 0) of every registered item no tab holds. Identity: the
 * registry name ({@code minecraft:stone}) and the metadata, or the stored enchantment of a book.</li>
 * <li>Blocks: one block view, metadata 0, for every block that has no item of its own (the item
 * entries already show every block that has one). The assemblies of the 1.8 agent (doors, beds,
 * double plants, crops...) are not listed yet: their 1.8 predicates are block states, which 1.7.10
 * spells as metadata bits (a limit of the U5B trial).</li>
 * <li>Entities: {@link Entities17} and {@code catalog/entities.json}, through {@link EntityEntries}.</li>
 * </ul>
 * 1.7.10 has no models: an icon or a block view is drawn by code from the textures
 * ({@code ItemRenderer}, {@code BlockRenderer}). Every block view and every three-dimensional
 * block icon is therefore {@code codeDriven}; a flat icon is when it is tinted, glinting or animated
 * by code (compass, clock), as in 1.8 (D-11).
 */
final class LegacyEnumerator {
    /**
     * The names 1.8 gives the enchantments of 1.7.10, by numeric id: 1.7.10 has no names of its own
     * for them (only translation keys), and its numeric ids are those 1.8 registers its names with. An
     * enchanted book's variant is that name, so that a book has the same identity in both versions.
     */
    private static final Map<Integer, String> ENCHANTMENT_NAMES = new HashMap<Integer, String>();

    static {
        String[] names = {"0", "protection", "1", "fire_protection", "2", "feather_falling", "3", "blast_protection",
                "4", "projectile_protection", "5", "respiration", "6", "aqua_affinity", "7", "thorns", "16",
                "sharpness", "17", "smite", "18", "bane_of_arthropods", "19", "knockback", "20", "fire_aspect", "21",
                "looting", "32", "efficiency", "33", "silk_touch", "34", "unbreaking", "35", "fortune", "48", "power",
                "49", "punch", "50", "flame", "51", "infinity", "61", "luck_of_the_sea", "62", "lure"};
        for (int i = 0; i < names.length; i += 2) {
            ENCHANTMENT_NAMES.put(Integer.valueOf(names[i]), "minecraft:" + names[i + 1]);
        }
    }

    private final Log log;
    private final List<String> untranslated = new ArrayList<String>();

    interface Log {
        void log(String level, String message);
    }

    LegacyEnumerator(Log log) {
        this.log = log;
        List<String> unnamed = new ArrayList<String>();
        for (Enchantment enchantment : Enchantment.BY_ID) {
            if (enchantment != null && !ENCHANTMENT_NAMES.containsKey(Integer.valueOf(enchantment.id))) {
                unnamed.add(enchantment.id + " (" + enchantment.getTranslationKey() + ")");
            }
        }
        if (!unnamed.isEmpty()) {
            log.log("warn", "enchantments without a 1.8 name, their books are told apart by id: " + unnamed);
        }
    }

    List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants) {
        untranslated.clear();
        OpaqueSprites.reset();
        List<RawEntry> entries = new ArrayList<RawEntry>();
        if (kinds.contains("item")) {
            items(entries);
        }
        if (kinds.contains("block")) {
            blocks(entries);
        }
        if (kinds.contains("entity")) {
            entities(entries, entityVariants == null ? EntityVariantOptions.DEFAULTS : entityVariants);
        }
        if (!untranslated.isEmpty()) {
            List<String> ids = new ArrayList<String>(new LinkedHashSet<String>(untranslated));
            log.log("warn", untranslated.size() + " entries (" + ids.size() + " identifiers) have no en_us name in the"
                    + " game; their translation key is used instead: " + preview(ids));
        }
        return includeVariants ? entries : firstPerId(entries);
    }

    // ---- entities ------------------------------------------------------------------------------

    private void entities(List<RawEntry> entries, EntityVariantOptions options) {
        List<EntityTypeFacts> facts = new ArrayList<EntityTypeFacts>();
        for (String key : Entities17.keys()) {
            String id = Entities17.id(key);
            String translationKey = "entity." + key + ".name";
            Map<String, String> names = new LinkedHashMap<String, String>();
            names.put("en_us", name(I18n.translate(translationKey), translationKey, id));
            facts.add(new EntityTypeFacts(id, names, Entities17.gameGroup(key), Entities17.spawnable(key)));
        }
        EntityEntries.Result result = EntityEntries.build(Entities17.catalog(), facts, options, Entities17.VALUES);
        for (String warning : result.warnings) {
            log.log("warn", warning);
        }
        entries.addAll(result.entries);
    }

    // ---- items ---------------------------------------------------------------------------------

    private void items(List<RawEntry> entries) {
        List<ItemStack> search = searchList();
        Map<String, List<String>> tabsByStack = new HashMap<String, List<String>>();
        List<ItemStack> tabOnly = new ArrayList<ItemStack>();
        Set<String> inSearch = new LinkedHashSet<String>();
        for (ItemStack stack : search) {
            inSearch.add(stackKey(stack));
        }
        for (CreativeModeTab tab : CreativeModeTab.ALL) {
            if (tab == null || tab == CreativeModeTab.SEARCH || tab == CreativeModeTab.INVENTORY) {
                continue;
            }
            List<ItemStack> stacks = new ArrayList<ItemStack>();
            tab.addItems(stacks);
            for (ItemStack stack : stacks) {
                if (stack == null || stack.getItem() == null) {
                    continue;
                }
                String key = stackKey(stack);
                List<String> tabs = tabsByStack.get(key);
                if (tabs == null) {
                    tabs = new ArrayList<String>(1);
                    tabsByStack.put(key, tabs);
                    if (!inSearch.contains(key)) {
                        tabOnly.add(stack);
                    }
                }
                if (!tabs.contains(tab.getName())) {
                    tabs.add(tab.getName());
                }
            }
        }
        Set<Item> seen = new LinkedHashSet<Item>();
        Set<String> emitted = new LinkedHashSet<String>();
        for (int order = 0; order < search.size(); order++) {
            ItemStack stack = search.get(order);
            String key = stackKey(stack);
            if (!emitted.add(key)) {
                continue;
            }
            seen.add(stack.getItem());
            entries.add(item(stack, true, tabsByStack.get(key), Integer.valueOf(order)));
        }
        for (ItemStack stack : tabOnly) {
            seen.add(stack.getItem());
            entries.add(item(stack, true, tabsByStack.get(stackKey(stack)), null));
        }
        for (Object element : Item.REGISTRY) {
            Item item = (Item) element;
            if (item != null && !seen.contains(item)) {
                entries.add(item(new ItemStack(item, 1, 0), false, null, null));
            }
        }
    }

    /** The search tab's list, built as {@code CreativeInventoryScreen.search} builds it. */
    @SuppressWarnings("unchecked")
    private static List<ItemStack> searchList() {
        List<ItemStack> list = new ArrayList<ItemStack>();
        for (Object element : Item.REGISTRY) {
            Item item = (Item) element;
            if (item != null && item.getCreativeModeTab() != null) {
                item.addToCreativeMenu(item, null, list);
            }
        }
        for (Enchantment enchantment : Enchantment.BY_ID) {
            if (enchantment != null && enchantment.category != null) {
                Items.ENCHANTED_BOOK.addToCreativeMenu(enchantment, list);
            }
        }
        List<ItemStack> result = new ArrayList<ItemStack>(list.size());
        for (ItemStack stack : list) {
            if (stack != null && stack.getItem() != null) {
                result.add(stack);
            }
        }
        return result;
    }

    private RawEntry item(ItemStack stack, boolean creativeIn, List<String> tabs, Integer order) {
        Item item = stack.getItem();
        String id = String.valueOf(Item.REGISTRY.getKey(item));
        int meta = stack.getMetadata();
        JsonObject data = new JsonObject();
        data.addProperty("meta", Integer.valueOf(meta));
        String nbt = null;
        if (stack.hasNbt()) {
            nbt = stack.getNbt().toString();
            checkNbtRoundTrip(id, stack, nbt);
            data.addProperty("nbt", nbt);
        }
        Map<String, Object> variantProps = new LinkedHashMap<String, Object>();
        if (item == Items.ENCHANTED_BOOK && nbt != null && bookVariant(stack, variantProps)) {
            // The book's meta is always 0: the stored enchantment is what tells the books apart.
        } else {
            variantProps.clear();
            variantProps.put("meta", Integer.valueOf(meta));
        }
        Map<String, String> names = new LinkedHashMap<String, String>();
        String translationKey = item.getTranslationKey(stack);
        names.put("en_us", name(stack.getHoverName(), translationKey + ".name", id + " (meta " + meta + ")"));
        Block block = item instanceof BlockItem ? Block.byItem(item) : null;
        List<String> traits = new ArrayList<String>();
        if (isPlant(block) || item == Items.REEDS) {
            traits.add("plant");
        }
        if (item.isDamageable()) {
            traits.add("damageable");
        }
        if (item instanceof ArmorItem || item instanceof SkullItem || block == Blocks.PUMPKIN) {
            traits.add("wearable");
        }
        if (block == Blocks.COMMAND_BLOCK || item == Items.COMMAND_BLOCK_MINECART) {
            traits.add("operator");
        }
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        boolean codeDriven = itemHints(stack, hints);
        return new RawEntry("item", id, variantProps, null, item instanceof BlockItem, names, creativeIn, tabs, order,
                stack.getMaxSize(), traits, new RawEntry.Legacy(Item.getId(item), meta, translationKey), codeDriven,
                hints, data, null);
    }

    private boolean bookVariant(ItemStack stack, Map<String, Object> variantProps) {
        NbtList stored = Items.ENCHANTED_BOOK.getStoredEnchantments(stack);
        if (stored == null || stored.size() != 1) {
            return false;
        }
        NbtCompound entry = stored.getCompound(0);
        int numeric = entry.getShort("id");
        String key = ENCHANTMENT_NAMES.get(Integer.valueOf(numeric));
        if (key == null) {
            key = "minecraft:enchantment_" + numeric;
        }
        variantProps.put("enchantment", key);
        variantProps.put("level", Integer.valueOf(entry.getShort("lvl")));
        return true;
    }

    private void checkNbtRoundTrip(String id, ItemStack stack, String nbt) {
        try {
            NbtElement parsed = SnbtParser.parse(nbt);
            if (!parsed.equals(stack.getNbt())) {
                log.log("warn", id + ": the tag " + nbt + " does not read back to the same tag");
            }
        } catch (Exception e) {
            log.log("warn", id + ": the tag " + nbt + " cannot be read back: " + e);
        }
    }

    /** Fills the hints of an item and tells whether its look comes from code (D-11, in doubt: true). */
    private static boolean itemHints(ItemStack stack, Map<String, Object> hints) {
        Item item = stack.getItem();
        String special = null;
        String texture = null;
        boolean tinted = false;
        boolean block3d = false;
        boolean opaque = false;
        try {
            Block block = Block.byItem(item);
            int type = block.getRenderType();
            block3d = stack.getAtlasType() == 0 && BlockRenderer.isItem3d(type);
            if (block3d) {
                // A three-dimensional block icon: BlockRenderer.renderAsItem draws the block itself.
                tinted = block.getColor(stack.getMetadata()) != 0xFFFFFF;
                if (type == 22) {
                    special = "block_entity";
                }
                texture = spriteName(block.getSprite(1, stack.getMetadata()));
            } else {
                tinted = item.getColorTint(stack, 0) != 0xFFFFFF
                        || (item.isLayered() && item.getColorTint(stack, 1) != 0xFFFFFF);
                texture = spriteName(stack.getSprite());
                opaque = OpaqueSprites.opaque(stack.getSprite(), stack.getAtlasType());
            }
        } catch (RuntimeException e) {
            special = "model_error";
        }
        if (item == Items.COMPASS) {
            special = "compass";
        } else if (item == Items.CLOCK) {
            special = "clock";
        }
        boolean glint = stack.hasEnchantmentGlint();
        hints.put("model", null);
        hints.put("texture", texture);
        hints.put("tinted", Boolean.valueOf(tinted));
        hints.put("special", special);
        hints.put("glint", Boolean.valueOf(glint));
        if (opaque) {
            // The flat icon fills its slot with opaque pixels: right, not a lost transparency (wave U5).
            hints.put("opaqueSprite", Boolean.TRUE);
        }
        return block3d || special != null || tinted || glint;
    }

    // ---- blocks --------------------------------------------------------------------------------

    private void blocks(List<RawEntry> entries) {
        for (Object element : Block.REGISTRY) {
            Block block = (Block) element;
            if (block != null && Item.byBlock(block) == null) {
                entries.add(defaultEntry(block));
            }
        }
    }

    private RawEntry defaultEntry(Block block) {
        String id = String.valueOf(Block.REGISTRY.getKey(block));
        JsonObject data = new JsonObject();
        data.addProperty("meta", Integer.valueOf(0));
        Map<String, String> names = new LinkedHashMap<String, String>();
        names.put("en_us", name(block.getName(), block.getTranslationKey() + ".name", id));
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        blockHints(block, 0, hints);
        List<String> traits = new ArrayList<String>();
        if (isPlant(block)) {
            traits.add("plant");
        }
        return new RawEntry("block", id, Collections.<String, Object>emptyMap(), null, false, names, false, null, null,
                0, traits, new RawEntry.Legacy(Block.getId(block), 0, block.getTranslationKey()), true, hints, data,
                null);
    }

    /** Hints of a block view. Its look always comes from code in 1.7.10 (no block models). */
    private static void blockHints(Block block, int meta, Map<String, Object> hints) {
        int type = block.getRenderType();
        String special = null;
        if (block instanceof LiquidBlock || type == 4) {
            special = "liquid";
        } else if (type == 22 || (type == -1 && block.hasBlockEntity())) {
            special = "block_entity";
        }
        String texture = null;
        try {
            texture = spriteName(block.getSprite(1, meta));
        } catch (RuntimeException e) {
            // A block whose sprite needs a world: no texture hint.
        }
        hints.put("texture", texture);
        hints.put("tinted", Boolean.valueOf(block.getColor(meta) != 0xFFFFFF));
        hints.put("special", special);
        hints.put("renderType", Integer.valueOf(type));
    }

    // ---- shared --------------------------------------------------------------------------------

    static boolean isPlant(Block block) {
        return block instanceof PlantBlock || block instanceof AbstractLeavesBlock || block instanceof VineBlock
                || block instanceof CactusBlock || block instanceof SugarCaneBlock || block instanceof CocoaBlock;
    }

    private static String spriteName(Sprite sprite) {
        return sprite == null ? null : sprite.getName();
    }

    /**
     * The name the game shows, or its translation key with a grouped warning when the game has no
     * text for it (1.7.10 then shows the key itself).
     */
    private String name(String shown, String translationKey, String what) {
        String text = shown == null ? "" : shown.trim();
        if (text.isEmpty() || text.equals(translationKey) || (text.endsWith(".name") && text.indexOf(' ') < 0)) {
            untranslated.add(what);
            return translationKey;
        }
        if (!englishLoaded()) {
            untranslated.add(what);
            return translationKey;
        }
        return text;
    }

    private static boolean englishLoaded() {
        try {
            String code = Minecraft.getInstance().getLanguageManager().getLanguage().getCode();
            return "en_US".equalsIgnoreCase(code);
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** Stable identity of a stack: item, meta and tag. */
    private static String stackKey(ItemStack stack) {
        return Item.getId(stack.getItem()) + ":" + stack.getMetadata() + ":"
                + (stack.hasNbt() ? stack.getNbt().toString() : "");
    }

    private static List<RawEntry> firstPerId(List<RawEntry> entries) {
        Map<String, RawEntry> first = new LinkedHashMap<String, RawEntry>();
        for (RawEntry entry : entries) {
            String key = entry.kind + "\n" + entry.id;
            if (!first.containsKey(key)) {
                first.put(key, entry);
            }
        }
        return new ArrayList<RawEntry>(first.values());
    }

    private static String preview(List<String> values) {
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < values.size() && i < 20; i++) {
            if (i > 0) {
                text.append(", ");
            }
            text.append(values.get(i));
        }
        if (values.size() > 20) {
            text.append(", …");
        }
        return text.toString();
    }
}
