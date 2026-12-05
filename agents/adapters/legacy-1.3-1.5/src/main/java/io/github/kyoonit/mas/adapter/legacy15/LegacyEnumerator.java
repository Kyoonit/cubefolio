package io.github.kyoonit.mas.adapter.legacy15;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.catalog.EntityEntries;
import io.github.kyoonit.mas.catalog.EntityTypeFacts;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.Base64;
import net.minecraft.block.Block;
import net.minecraft.block.CactusBlock;
import net.minecraft.block.CocoaBlock;
import net.minecraft.block.LeavesBlock;
import net.minecraft.block.LiquidBlock;
import net.minecraft.block.PlantBlock;
import net.minecraft.block.SugarCaneBlock;
import net.minecraft.block.VineBlock;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.item.BlockItem;
import net.minecraft.item.CreativeModeTab;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.locale.I18n;
import net.minecraft.locale.Language;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtIo;
import net.minecraft.nbt.NbtList;

/**
 * The entries of Minecraft 1.5.2, listed by the rules of the 1.7.10 agent (themselves the 1.8
 * agent's) so that the versions name the same things.
 *
 * <ul>
 * <li>Identity. 1.5.2 has numeric ids only. An element is named by the registry name Minecraft
 * 1.7.10 gives the same numeric id ({@code /ids/legacy-names.json}): every id 1.5.2 uses names the
 * same object in 1.7.10, which kept the numeric ids under its names, except block 95 (the locked
 * chest of 1.5.2, stained glass in 1.7.10). An id the table lacks is named from its translation key
 * ({@code tile.lockedchest} → {@code minecraft:lockedchest}) and listed in a warning. The numeric
 * id is kept in {@code legacy.numericId} and in {@code data.id}, which the renderer reads.</li>
 * <li>Items: the creative search tab's list, built as {@code CreativeInventoryScreen.search} builds
 * it (every item of a tab, then one enchanted book per enchantment and level), then the stacks
 * only a tab holds, then one stack (meta 0) of every other item, except an item whose name an item
 * listed before already has (the automatic block item of the bed block is {@code minecraft:bed},
 * like the bed).</li>
 * <li>Blocks: one block view, metadata 0, for every block whose item is not listed: the automatic
 * {@code BlockItem} ({@code Block}'s static initialiser makes one for every block nobody gave an
 * item), in no creative tab, whose name an item listed before has (the bed, the doors, the crops,
 * the cake, the cauldron: another item places them, as 1.7.10 gives them no item). A block whose
 * automatic item is listed (lava, fire, the wall sign) is that item only, never listed twice.</li>
 * <li>Entities: {@link Entities15} and {@code catalog/entities.json}, through {@link EntityEntries}.</li>
 * </ul>
 * 1.5.2 has no models: an icon or a block view is drawn by code from the textures, so every block
 * view and every three-dimensional block icon is {@code codeDriven}; a flat icon is when it is
 * tinted, glinting or animated by code (compass, clock), as in 1.8 (D-11). Before 1.5 the game also
 * draws some atlas cells by code at every tick (water, lava, their flowing cells, fire, the portal,
 * the compass, the clock: {@code Atlases.dynamicCell}); an icon or a block view that shows one is
 * {@code codeDriven} with the hint {@code animated: true}, the reason (its atlases alone cannot tell
 * when its image changes).
 */
final class LegacyEnumerator {
    private static final String NAMES = "/ids/legacy-names.json";
    /** The names 1.8 gives the enchantments, by numeric id (the ids of 1.5.2 are 1.8's). */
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

    private static volatile Map<Integer, String> blockNames;
    private static volatile Map<Integer, String> itemNames;

    private final Log log;
    private final List<String> untranslated = new ArrayList<String>();
    private final Set<String> unnamed = new LinkedHashSet<String>();
    /** The item each name belongs to, as {@link #items} lists them; built on first use. */
    private Map<String, Item> owners;

    interface Log {
        void log(String level, String message);
    }

    LegacyEnumerator(Log log) {
        this.log = log;
        loadNames();
        List<String> withoutName = new ArrayList<String>();
        for (Enchantment enchantment : Enchantment.BY_ID) {
            if (enchantment != null && !ENCHANTMENT_NAMES.containsKey(Integer.valueOf(enchantment.id))) {
                withoutName.add(enchantment.id + " (" + enchantment.getTranslationKey() + ")");
            }
        }
        if (!withoutName.isEmpty()) {
            log.log("warn", "enchantments without a 1.8 name, their books are told apart by id: " + withoutName);
        }
    }

    List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants) {
        untranslated.clear();
        unnamed.clear();
        owners = null;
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
        if (!unnamed.isEmpty()) {
            log.log("warn", unnamed.size() + " numeric ids have no 1.7.10 name and are named from their translation"
                    + " key: " + preview(new ArrayList<String>(unnamed)));
        }
        return includeVariants ? entries : firstPerId(entries);
    }

    // ---- identity ------------------------------------------------------------------------------

    private static void loadNames() {
        if (blockNames != null) {
            return;
        }
        InputStream in = LegacyEnumerator.class.getResourceAsStream(NAMES);
        if (in == null) {
            throw new IllegalStateException("the agent jar lacks " + NAMES);
        }
        Map<Integer, String> blocks = new HashMap<Integer, String>();
        Map<Integer, String> items = new HashMap<Integer, String>();
        try {
            try {
                Reader reader = new InputStreamReader(in, "UTF-8");
                JsonObject root = new JsonParser().parse(reader).getAsJsonObject();
                for (Map.Entry<String, JsonElement> e : root.getAsJsonObject("blocks").entrySet()) {
                    blocks.put(Integer.valueOf(e.getKey()), "minecraft:" + e.getValue().getAsString());
                }
                for (Map.Entry<String, JsonElement> e : root.getAsJsonObject("items").entrySet()) {
                    items.put(Integer.valueOf(e.getKey()), "minecraft:" + e.getValue().getAsString());
                }
            } finally {
                in.close();
            }
        } catch (IOException e) {
            throw new IllegalStateException(NAMES + " could not be read: " + e, e);
        }
        itemNames = items;
        blockNames = blocks;
    }

    /** The identity of a block: its 1.7.10 name, or a name from its translation key. */
    String blockId(Block block) {
        String name = blockNames.get(Integer.valueOf(block.id));
        if (name == null) {
            name = fromKey(block.getTranslationKey());
            unnamed.add("block " + block.id + " → " + name);
        }
        return name;
    }

    /** The identity of an item: a block item has its block's name, as in 1.7.10. */
    String itemId(Item item) {
        String name = item.id < 256 ? blockNames.get(Integer.valueOf(item.id)) : itemNames.get(Integer.valueOf(item.id));
        if (name == null) {
            name = fromKey(item.getTranslationKey());
            unnamed.add("item " + item.id + " → " + name);
        }
        return name;
    }

    private static String fromKey(String translationKey) {
        String key = translationKey == null ? "unknown" : translationKey;
        if (key.startsWith("tile.") || key.startsWith("item.")) {
            key = key.substring(5);
        }
        return "minecraft:" + key.replaceAll("[^A-Za-z0-9_]", "_").toLowerCase(Locale.ROOT);
    }

    // ---- entities ------------------------------------------------------------------------------

    private void entities(List<RawEntry> entries, EntityVariantOptions options) {
        List<EntityTypeFacts> facts = new ArrayList<EntityTypeFacts>();
        for (String key : Entities15.keys()) {
            String id = Entities15.id(key);
            String translationKey = "entity." + key + ".name";
            Map<String, String> names = new LinkedHashMap<String, String>();
            names.put("en_us", name(I18n.translate(translationKey), translationKey, id));
            facts.add(new EntityTypeFacts(id, names, Entities15.gameGroup(key), Entities15.spawnable(key)));
        }
        EntityEntries.Result result = EntityEntries.build(Entities15.catalog(), facts, options, Entities15.VALUES);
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
        List<String> shadowed = new ArrayList<String>();
        for (Item item : Item.BY_ID) {
            if (item == null || seen.contains(item)) {
                continue;
            }
            String id = itemId(item);
            Item owner = owners().get(id);
            if (owner != item) {
                shadowed.add(item.id + " (" + id + ", already item " + owner.id + ")");
                continue;
            }
            entries.add(item(new ItemStack(item, 1, 0), false, null, null));
        }
        if (!shadowed.isEmpty()) {
            log.log("info", "items left out because an item listed before has their name: " + preview(shadowed));
        }
    }

    /**
     * The item each name belongs to: the first item that has it, in the order {@link #items} lists
     * items (those of a creative tab, then the others by numeric id). An item a name does not belong
     * to is left out of the items, and its block, if it is the automatic item, is a block view.
     */
    private Map<String, Item> owners() {
        if (owners == null) {
            Map<String, Item> map = new HashMap<String, Item>();
            for (int pass = 0; pass < 2; pass++) {
                for (Item item : Item.BY_ID) {
                    if (item != null && (item.getCreativeModeTab() != null) == (pass == 0)) {
                        String id = itemId(item);
                        if (!map.containsKey(id)) {
                            map.put(id, item);
                        }
                    }
                }
            }
            owners = map;
        }
        return owners;
    }

    /** The search tab's list, built as {@code CreativeInventoryScreen.search} builds it. */
    @SuppressWarnings("unchecked")
    private static List<ItemStack> searchList() {
        List<ItemStack> list = new ArrayList<ItemStack>();
        for (Item item : Item.BY_ID) {
            if (item != null && item.getCreativeModeTab() != null) {
                item.addToCreativeMenu(item.id, null, list);
            }
        }
        Books.addEnchantedBooks(list);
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
        String id = itemId(item);
        int meta = stack.getMetadata();
        JsonObject data = new JsonObject();
        data.addProperty("id", Integer.valueOf(item.id));
        data.addProperty("meta", Integer.valueOf(meta));
        if (stack.hasNbt()) {
            data.addProperty("nbt64", encode(stack.getNbt()));
        }
        Map<String, Object> variantProps = new LinkedHashMap<String, Object>();
        if (Books.isEnchantedBook(item) && stack.hasNbt() && bookVariant(stack, variantProps)) {
            // The book's meta is always 0: the stored enchantment is what tells the books apart.
        } else {
            variantProps.clear();
            variantProps.put("meta", Integer.valueOf(meta));
        }
        Map<String, String> names = new LinkedHashMap<String, String>();
        // A block without a key of its own (the piston head) has none before 1.5 (null, which the game's
        // own name code writes "null"), "tile.null" from 1.5.
        String translationKey = String.valueOf(item.getTranslationKey(stack));
        names.put("en_us", name(Era.hoverName(stack), translationKey + ".name", id + " (meta " + meta + ")"));
        Block block = item.id < 256 ? Block.BY_ID[item.id] : null;
        List<String> traits = new ArrayList<String>();
        if (isPlant(block) || item == Item.REEDS) {
            traits.add("plant");
        }
        if (item.isDamageable()) {
            traits.add("damageable");
        }
        if (Era.wearable(item, block)) {
            traits.add("wearable");
        }
        if (Era.operatorBlock(block)) {
            traits.add("operator");
        }
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        boolean codeDriven = itemHints(stack, block, hints);
        return new RawEntry("item", id, variantProps, null, item instanceof BlockItem, names, creativeIn, tabs, order,
                stack.getMaxSize(), traits, new RawEntry.Legacy(item.id, meta, translationKey), codeDriven, hints, data,
                null);
    }

    private static boolean bookVariant(ItemStack stack, Map<String, Object> variantProps) {
        NbtList stored = Books.storedEnchantments(stack);
        if (stored == null || stored.size() != 1) {
            return false;
        }
        NbtCompound entry = (NbtCompound) stored.get(0);
        int numeric = entry.getShort("id");
        String key = ENCHANTMENT_NAMES.get(Integer.valueOf(numeric));
        if (key == null) {
            key = "minecraft:enchantment_" + numeric;
        }
        variantProps.put("enchantment", key);
        variantProps.put("level", Integer.valueOf(entry.getShort("lvl")));
        return true;
    }

    /** Fills the hints of an item and tells whether its look comes from code (D-11, in doubt: true). */
    private static boolean itemHints(ItemStack stack, Block block, Map<String, Object> hints) {
        Item item = stack.getItem();
        String special = null;
        String texture = null;
        boolean tinted = false;
        boolean block3d = false;
        boolean opaque = false;
        boolean animated = false;
        try {
            // The test of ItemRenderer.renderGuiItem for a three-dimensional block icon.
            block3d = Era.block3d(stack, block);
            animated = Era.animatedIcon(stack, block, block3d);
            if (block3d) {
                tinted = block.getColor(stack.getMetadata()) != 0xFFFFFF;
                if (block.getRenderType() == 22) {
                    special = "block_entity";
                }
                texture = Era.blockTexture(block, stack.getMetadata());
            } else {
                tinted = Era.colorTint(stack, 0) != 0xFFFFFF
                        || (item.isLayered() && Era.colorTint(stack, 1) != 0xFFFFFF);
                texture = Era.iconTexture(stack);
                opaque = Era.opaqueIcon(stack);
            }
        } catch (RuntimeException e) {
            special = "model_error";
        }
        if (item == Item.COMPASS) {
            special = "compass";
        } else if (item == Item.CLOCK) {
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
        if (animated) {
            // A cell the game redraws by code at every tick (before 1.5): code-driven, the reason.
            hints.put("animated", Boolean.TRUE);
        }
        return block3d || special != null || tinted || glint || animated;
    }

    // ---- blocks --------------------------------------------------------------------------------

    private void blocks(List<RawEntry> entries) {
        for (Block block : Block.BY_ID) {
            if (block != null && !itemListed(block)) {
                entries.add(defaultEntry(block));
            }
        }
    }

    /**
     * Whether the block is listed through its item: it has one, made for it or in a creative tab, or
     * the automatic one under a name no other item has.
     */
    private boolean itemListed(Block block) {
        Item item = block.id < Item.BY_ID.length ? Item.BY_ID[block.id] : null;
        if (item == null) {
            return false;
        }
        if (item.getClass() != BlockItem.class || item.getCreativeModeTab() != null) {
            return true;
        }
        return owners().get(itemId(item)) == item;
    }

    private RawEntry defaultEntry(Block block) {
        String id = blockId(block);
        JsonObject data = new JsonObject();
        data.addProperty("id", Integer.valueOf(block.id));
        data.addProperty("meta", Integer.valueOf(0));
        Map<String, String> names = new LinkedHashMap<String, String>();
        String translationKey = String.valueOf(block.getTranslationKey()); // as for an item
        names.put("en_us", name(block.getName(), translationKey + ".name", id));
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        blockHints(block, 0, hints);
        List<String> traits = new ArrayList<String>();
        if (isPlant(block)) {
            traits.add("plant");
        }
        return new RawEntry("block", id, Collections.<String, Object>emptyMap(), null, false, names, false, null, null,
                0, traits, new RawEntry.Legacy(block.id, 0, translationKey), true, hints, data, null);
    }

    /** Hints of a block view. Its look always comes from code in 1.5.2 (no block models). */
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
            texture = Era.blockTexture(block, meta);
        } catch (RuntimeException e) {
            // A block whose sprite needs a world: no texture hint.
        }
        boolean animated = false;
        try {
            animated = Era.animatedBlock(block, meta);
        } catch (RuntimeException e) {
            // A block whose sprite needs a world: the view is code-driven anyway.
        }
        hints.put("texture", texture);
        hints.put("tinted", Boolean.valueOf(block.getColor(meta) != 0xFFFFFF));
        hints.put("special", special);
        hints.put("renderType", Integer.valueOf(type));
        if (animated) {
            // A cell the game redraws by code at every tick (before 1.5): the reason, besides the code.
            hints.put("animated", Boolean.TRUE);
        }
    }

    // ---- NBT -----------------------------------------------------------------------------------

    /** The binary form of a tag (NbtIo, uncompressed) in Base64: 1.5.2 has no text form of NBT. */
    static String encode(NbtCompound nbt) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try {
            DataOutputStream out = new DataOutputStream(bytes);
            NbtIo.write(nbt, out);
            out.flush();
        } catch (IOException e) {
            throw new IllegalStateException("a tag could not be written: " + e, e);
        }
        return Base64.getEncoder().encodeToString(bytes.toByteArray());
    }

    /** The tag {@link #encode} wrote. */
    static NbtCompound decode(String text) throws IOException {
        byte[] bytes = Base64.getDecoder().decode(text);
        return NbtIo.read(new DataInputStream(new ByteArrayInputStream(bytes)));
    }

    // ---- shared --------------------------------------------------------------------------------

    static boolean isPlant(Block block) {
        return block instanceof PlantBlock || block instanceof LeavesBlock || block instanceof VineBlock
                || block instanceof CactusBlock || block instanceof SugarCaneBlock || block instanceof CocoaBlock;
    }

    /**
     * The name the game shows, or its translation key with a grouped warning when the game has no
     * text for it (1.5.2 then shows the key itself).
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
            return "en_US".equalsIgnoreCase(Language.getInstance().getCurrentCode());
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** Stable identity of a stack: item, meta and tag. */
    private static String stackKey(ItemStack stack) {
        return stack.getItem().id + ":" + stack.getMetadata() + ":" + (stack.hasNbt() ? encode(stack.getNbt()) : "");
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
