package io.github.kyoonit.mas.adapter.legacy12;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.github.kyoonit.mas.adapter.legacy12.mixin.CreativeMenuAccessor;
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
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import net.minecraft.block.Block;
import net.minecraft.block.BlockWithBlockEntity;
import net.minecraft.block.CactusBlock;
import net.minecraft.block.LeavesBlock;
import net.minecraft.block.LiquidBlock;
import net.minecraft.block.PlantBlock;
import net.minecraft.block.SugarCaneBlock;
import net.minecraft.block.VineBlock;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screen.game.inventory.CreativeInventoryScreen;
import net.minecraft.client.render.block.BlockRenderer;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.inventory.menu.InventoryMenu;
import net.minecraft.item.ArmorItem;
import net.minecraft.item.BlockItem;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.locale.I18n;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtIo;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * The entries of Minecraft 1.0 to 1.2.5, listed by the rules of the 1.5.2 agent (themselves the
 * 1.7.10 and 1.8 agents') so that the versions name the same things.
 *
 * <ul>
 * <li>Identity. These versions have numeric ids only. An element is named by the registry name
 * Minecraft 1.7.10 gives the same numeric id ({@code /ids/legacy-names.json}, the 1.5.2 agent's
 * table). An id the table lacks is named from its translation key ({@code tile.lockedchest} →
 * {@code minecraft:lockedchest}) and listed in a warning. The numeric id is kept in
 * {@code legacy.numericId} and in {@code data.id}, which the renderer reads.</li>
 * <li>Items. There are no creative tabs before 1.3: the creative inventory is one list, which the
 * game builds in its screen's menu (a fixed list of blocks with their kinds, every item from id 256
 * on but the potion and the spawn egg, the dyes, one spawn egg per egg the game knows). That list,
 * built by the game's own code, plays the part of the later search tab ({@code creative} and its
 * order); then one stack (meta 0) of every other item of {@code Item.BY_ID}, except an item whose
 * name an item listed before already has.</li>
 * <li>Blocks: one block view, metadata 0, for every block whose item is not listed: the automatic
 * {@code BlockItem} ({@code Block}'s static initialiser makes one for every block nobody gave an
 * item), not in the creative list, whose name an item listed before has (the bed, the doors, the
 * crops, the cake, the cauldron). A block whose automatic item is listed (water, lava, fire) is that
 * item only, never listed twice.</li>
 * <li>Entities: {@link Entities12} and {@code catalog/entities.json}, through {@link EntityEntries}.</li>
 * </ul>
 * These versions have no models and no named sprites: an icon or a block view is drawn by code from
 * the 16 × 16 slots of two atlases ({@code /terrain.png} for blocks, {@code /gui/items.png} for
 * items), so every block view and every three-dimensional block icon is {@code codeDriven}; a flat
 * icon is when it is tinted, glinting or animated by code (compass, clock), as in 1.8 (D-11). The
 * texture hint names the atlas and the slot ({@code terrain.png#18}). The game also draws some slots
 * by code at every tick (water, lava, their flowing slots, fire, the portal, the compass, the clock:
 * {@link AnimatedTextures#drawnByCode}); an icon or a block view that shows one is {@code codeDriven}
 * with the hint {@code animated: true}, the reason (its atlases alone cannot tell when its image
 * changes).
 */
final class LegacyEnumerator {
    private static final String NAMES = "/ids/legacy-names.json";
    /** The names 1.8 gives the enchantments, by numeric id (the ids of 1.2.5 are 1.8's). */
    private static final Map<Integer, String> ENCHANTMENT_NAMES = new HashMap<Integer, String>();
    private static final String TERRAIN = "/terrain.png";
    private static final String ITEMS = "/gui/items.png";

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
    /** The items of the game's creative list; built on first use. */
    private Set<Item> inCreative;
    /** The atlases' pixels as the game uploaded them, read once per enumeration. */
    private final Map<String, Atlas> atlases = new HashMap<String, Atlas>();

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
            log.log("warn", "enchantments without a 1.8 name: " + withoutName);
        }
    }

    List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants) {
        untranslated.clear();
        unnamed.clear();
        owners = null;
        inCreative = null;
        atlases.clear();
        List<RawEntry> entries = new ArrayList<RawEntry>();
        try {
            if (kinds.contains("item")) {
                items(entries);
            }
            if (kinds.contains("block")) {
                blocks(entries);
            }
            if (kinds.contains("entity")) {
                entities(entries, entityVariants == null ? EntityVariantOptions.DEFAULTS : entityVariants);
            }
        } finally {
            atlases.clear();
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

    /**
     * The translation key of an element as this version's own {@code getTranslationKey()} returns it
     * (I-2), never null. 1.0 to 1.2.5 return the bare key field ({@code "tile." + name} once set), null
     * for a block the game never names (piston head 34, moving piston 36, silverfish stone 97, end
     * portal 119): recorded {@code String.valueOf}, so {@code "null"}, as legacy-1.3-1.5 records the
     * same method of 1.3 and 1.4 (the same bytecode). Not 1.5's {@code "tile.null"}: 1.5 builds
     * {@code "tile." + key} in the method itself, these versions do not.
     */
    static String keyOf(String gameKey) {
        return String.valueOf(gameKey);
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
        for (String key : Entities12.keys()) {
            String id = Entities12.id(key);
            String translationKey = "entity." + key + ".name";
            Map<String, String> names = new LinkedHashMap<String, String>();
            names.put("en_us", name(I18n.translate(translationKey), translationKey, id));
            facts.add(new EntityTypeFacts(id, names, Entities12.gameGroup(key), Entities12.spawnable(key)));
        }
        EntityEntries.Result result = EntityEntries.build(Entities12.catalog(), facts, options, Entities12.VALUES);
        for (String warning : result.warnings) {
            log.log("warn", warning);
        }
        entries.addAll(result.entries);
    }

    // ---- items ---------------------------------------------------------------------------------

    private void items(List<RawEntry> entries) {
        List<ItemStack> creative = creativeList();
        Set<Item> seen = new LinkedHashSet<Item>();
        Set<String> emitted = new LinkedHashSet<String>();
        for (int order = 0; order < creative.size(); order++) {
            ItemStack stack = creative.get(order);
            String key = stackKey(stack);
            if (!emitted.add(key)) {
                continue;
            }
            seen.add(stack.getItem());
            entries.add(item(stack, true, Integer.valueOf(order)));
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
            entries.add(item(new ItemStack(item, 1, 0), false, null));
        }
        if (!shadowed.isEmpty()) {
            log.log("info", "items left out because an item listed before has their name: " + preview(shadowed));
        }
    }

    /**
     * The creative inventory's list, as the game builds it: the menu of the creative inventory
     * screen, made here for the studio's player and read, never shown. Making it changes nothing
     * the game keeps: the player's open menu is put back, and the making counts for no achievement.
     */
    private static List<ItemStack> creativeList() {
        Minecraft mc = Game.mc();
        if (mc.player == null) {
            throw new IllegalStateException("the studio world is not open: no player to make the creative list for");
        }
        InventoryMenu open = mc.player.menu;
        List<?> listed;
        Hooks.listingCreative(true);
        try {
            CreativeInventoryScreen screen = new CreativeInventoryScreen(mc.player);
            listed = ((CreativeMenuAccessor) (Object) screen.menu).mas$items();
        } finally {
            Hooks.listingCreative(false);
            mc.player.menu = open;
        }
        List<ItemStack> result = new ArrayList<ItemStack>(listed.size());
        for (Object element : listed) {
            if (element instanceof ItemStack && ((ItemStack) element).getItem() != null) {
                result.add((ItemStack) element);
            }
        }
        return result;
    }

    /** Whether the game's creative list holds the item (in any kind). */
    private boolean inCreative(Item item) {
        if (inCreative == null) {
            Set<Item> set = new HashSet<Item>();
            for (ItemStack stack : creativeList()) {
                set.add(stack.getItem());
            }
            inCreative = set;
        }
        return inCreative.contains(item);
    }

    /**
     * The item each name belongs to: the first item that has it, in the order {@link #items} lists
     * items (those of the creative list, then the others by numeric id). An item a name does not
     * belong to is left out of the items, and its block, if it is the automatic item, is a block view.
     */
    private Map<String, Item> owners() {
        if (owners == null) {
            Map<String, Item> map = new HashMap<String, Item>();
            for (int pass = 0; pass < 2; pass++) {
                for (Item item : Item.BY_ID) {
                    if (item != null && inCreative(item) == (pass == 0)) {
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

    private RawEntry item(ItemStack stack, boolean creativeIn, Integer order) {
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
        variantProps.put("meta", Integer.valueOf(meta));
        Map<String, String> names = new LinkedHashMap<String, String>();
        String translationKey = keyOf(item.getTranslationKey(stack));
        names.put("en_us", name(item.getName(stack), translationKey + ".name", id + " (meta " + meta + ")"));
        Block block = item.id < 256 ? Block.BY_ID[item.id] : null;
        List<String> traits = new ArrayList<String>();
        if (isPlant(block) || item == Item.REEDS) {
            traits.add("plant");
        }
        if (item.isDamageable()) {
            traits.add("damageable");
        }
        if (item instanceof ArmorItem || block == Block.PUMPKIN) {
            traits.add("wearable");
        }
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        boolean codeDriven = itemHints(stack, block, hints);
        return new RawEntry("item", id, variantProps, null, item instanceof BlockItem, names, creativeIn, null, order,
                stack.getMaxSize(), traits, new RawEntry.Legacy(item.id, meta, translationKey), codeDriven, hints, data,
                null);
    }

    /** Fills the hints of an item and tells whether its look comes from code (D-11, in doubt: true). */
    private boolean itemHints(ItemStack stack, Block block, Map<String, Object> hints) {
        Item item = stack.getItem();
        int meta = stack.getMetadata();
        String special = null;
        String texture = null;
        boolean tinted = false;
        boolean block3d = false;
        boolean opaque = false;
        boolean animated = false;
        try {
            // The test of ItemRenderer.renderGuiItem for a three-dimensional block icon.
            block3d = block != null && BlockRenderer.isItem3d(block.getRenderType());
            if (block3d) {
                animated = AnimatedTextures.blockDrawnByCode(Game.mc(), block, meta);
                tinted = block.getColor(meta) != 0xFFFFFF || Era.tint(item, meta, 0) != 0xFFFFFF;
                if (block.getRenderType() == 22) {
                    special = "block_entity";
                }
                texture = slot(TERRAIN, block.getSprite(1, meta));
            } else {
                boolean layered = Era.layered(item);
                tinted = Era.tint(item, meta, 0) != 0xFFFFFF || (layered && Era.tint(item, meta, 1) != 0xFFFFFF);
                // ItemRenderer.renderGuiItem: a layered item always draws from the item atlas.
                String atlas = item.id < 256 && !layered ? TERRAIN : ITEMS;
                int sprite = stack.getSprite();
                texture = slot(atlas, sprite);
                opaque = !layered && opaqueSlot(atlas, sprite);
                animated = AnimatedTextures.drawnByCode(Game.mc(), ITEMS.equals(atlas), sprite);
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
            // A slot the game redraws by code at every tick: code-driven, the reason.
            hints.put("animated", Boolean.TRUE);
        }
        return block3d || special != null || tinted || glint || animated;
    }

    /** The texture hint of an atlas slot: {@code terrain.png#18}. */
    private static String slot(String atlas, int sprite) {
        return sprite < 0 ? null : atlas.substring(atlas.lastIndexOf('/') + 1) + "#" + sprite;
    }

    /**
     * Whether every pixel of a flat icon's 16 × 16 slot passes the slots' alpha test in the atlas as
     * the game uploaded it (with the session's frame of the animated textures, which a studio session
     * shows): its icon then fills the slot opaque, blending being off in the slots
     * ({@link LegacyRenderBackend#drawnOpaqueInSlot}).
     */
    private boolean opaqueSlot(String atlas, int sprite) {
        if (sprite < 0 || sprite > 255) {
            return false;
        }
        Atlas pixels = atlases.get(atlas);
        if (pixels == null) {
            pixels = Atlas.read(Game.mc(), atlas);
            atlases.put(atlas, pixels);
        }
        return pixels.opaque(sprite);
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
     * Whether the block is listed through its item: it has one, made for it or in the creative list,
     * or the automatic one under a name no other item has.
     */
    private boolean itemListed(Block block) {
        Item item = block.id < Item.BY_ID.length ? Item.BY_ID[block.id] : null;
        if (item == null) {
            return false;
        }
        if (item.getClass() != BlockItem.class || inCreative(item)) {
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
        String translationKey = keyOf(block.getTranslationKey());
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

    /** Hints of a block view. Its look always comes from code before 1.8 (no block models). */
    private static void blockHints(Block block, int meta, Map<String, Object> hints) {
        int type = block.getRenderType();
        String special = null;
        if (block instanceof LiquidBlock || type == 4) {
            special = "liquid";
        } else if (type == 22 || (type == -1 && block instanceof BlockWithBlockEntity)) {
            special = "block_entity";
        }
        String texture = null;
        try {
            texture = slot(TERRAIN, block.getSprite(1, meta));
        } catch (RuntimeException e) {
            // A block whose sprite needs a world: no texture hint.
        }
        boolean animated = false;
        try {
            animated = AnimatedTextures.blockDrawnByCode(Game.mc(), block, meta);
        } catch (RuntimeException e) {
            // A block whose sprite needs a world: the view is code-driven anyway.
        }
        hints.put("texture", texture);
        hints.put("tinted", Boolean.valueOf(block.getColor(meta) != 0xFFFFFF));
        hints.put("special", special);
        hints.put("renderType", Integer.valueOf(type));
        if (animated) {
            // A slot the game redraws by code at every tick: the reason, besides the code.
            hints.put("animated", Boolean.TRUE);
        }
    }

    // ---- NBT -----------------------------------------------------------------------------------

    /** The binary form of a tag (NbtIo, uncompressed) in Base64: there is no text form of NBT before 1.7. */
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
                || block instanceof CactusBlock || block instanceof SugarCaneBlock;
    }

    /**
     * The name the game shows, or its translation key with a grouped warning when the game has no
     * text for it (the game then shows the key itself).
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
            return Era.englishLoaded();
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

    /** An atlas's pixels (RGBA), read back from the texture the game uploaded; render thread. */
    private static final class Atlas {
        private final ByteBuffer pixels;
        private final int width;
        private final int height;

        private Atlas(ByteBuffer pixels, int width, int height) {
            this.pixels = pixels;
            this.width = width;
            this.height = height;
        }

        static Atlas read(Minecraft mc, String path) {
            int bound = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
            try {
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, mc.textureManager.load(path));
                int width = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_WIDTH);
                int height = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_HEIGHT);
                ByteBuffer buffer = BufferUtils.createByteBuffer(Math.max(1, width * height * 4));
                GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
                GL11.glGetTexImage(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, buffer);
                return new Atlas(buffer, width, height);
            } finally {
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, bound);
            }
        }

        /** Whether every pixel of the slot (16 × 16 of a 16 × 16 grid) is drawn opaque in an item slot. */
        boolean opaque(int sprite) {
            int cell = width / 16;
            if (cell < 1 || height / 16 != cell) {
                return false;
            }
            int x0 = sprite % 16 * cell;
            int y0 = sprite / 16 * cell;
            for (int y = y0; y < y0 + cell; y++) {
                for (int x = x0; x < x0 + cell; x++) {
                    if (!LegacyRenderBackend.drawnOpaqueInSlot(pixels.get((y * width + x) * 4 + 3) & 0xFF)) {
                        return false;
                    }
                }
            }
            return true;
        }
    }
}
