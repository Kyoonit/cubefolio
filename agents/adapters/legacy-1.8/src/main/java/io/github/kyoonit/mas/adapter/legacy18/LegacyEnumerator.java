package io.github.kyoonit.mas.adapter.legacy18;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import io.github.kyoonit.mas.adapter.legacy18.mixin.ItemModelShaperAccessor;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.catalog.Assembly;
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
import net.minecraft.block.CactusBlock;
import net.minecraft.block.ChestBlock;
import net.minecraft.block.CocoaBlock;
import net.minecraft.block.DoublePlantBlock;
import net.minecraft.block.LiquidBlock;
import net.minecraft.block.PlantBlock;
import net.minecraft.block.SugarCaneBlock;
import net.minecraft.block.VineBlock;
import net.minecraft.block.state.BlockState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.model.block.BakedModel;
import net.minecraft.client.render.model.block.BakedQuad;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import net.minecraft.client.resource.model.ItemModelLocationProvider;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.item.ArmorItem;
import net.minecraft.item.BlockItem;
import net.minecraft.item.CreativeModeTab;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.Items;
import net.minecraft.item.SkullItem;
import net.minecraft.locale.I18n;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtList;
import net.minecraft.nbt.SnbtParser;
import net.minecraft.block.Blocks;
import net.minecraft.util.math.Direction;

/**
 * Reads the elements of Minecraft 1.8 (plan of wave 03, 2.2) on the render thread.
 *
 * <ul>
 * <li>Items: the creative search list of the game ({@code CreativeInventoryScreen}: every registry
 * item with a tab through {@code getSubItems}, then every enchanted book of every level) gives the
 * order; the tabs other than search and inventory give {@code creative.tabs}; every registry item
 * with no stack there follows with {@code creative.in: false} and meta 0. One entry per stack:
 * {@code data {"meta": n}} (and {@code "nbt"} in the game's SNBT when the stack has a tag),
 * {@code variantProps {"meta": n}} (enchanted books: {@code {"enchantment", "level"}}, as their meta
 * is always 0), {@code legacy} with the numeric id, the meta and the unlocalized name.</li>
 * <li>Blocks: the assemblies ({@link Assemblies18}), then the default state of each block that has
 * no item and no assembly ({@code data {"state": …}}).</li>
 * <li>Entities: every creatable type of the game's entity list ({@link Entities18}) and its variants
 * from {@code catalog/entities.json}, built by {@code EntityEntries} (wave 04).</li>
 * </ul>
 */
final class LegacyEnumerator {
    private final Assemblies18 assemblies;
    private final Log log;
    private final Map<Integer, String> enchantmentKeys = new HashMap<Integer, String>();
    private final List<String> untranslated = new ArrayList<String>();

    interface Log {
        void log(String level, String message);
    }

    LegacyEnumerator(Assemblies18 assemblies, Log log) {
        this.assemblies = assemblies;
        this.log = log;
        for (String key : GameCalls.enchantmentKeys()) {
            Enchantment enchantment = Enchantment.byKey(key);
            if (enchantment != null) {
                enchantmentKeys.put(Integer.valueOf(enchantment.id), key.indexOf(':') < 0 ? "minecraft:" + key : key);
            }
        }
    }

    List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants) {
        untranslated.clear();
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

    /**
     * One entry per creatable type and variant ({@link Entities18}, {@code catalog/entities.json},
     * {@code EntityEntries}); the name is the game's {@code entity.<name>.name} text.
     */
    private void entities(List<RawEntry> entries, EntityVariantOptions options) {
        List<EntityTypeFacts> facts = new ArrayList<EntityTypeFacts>();
        for (String key : Entities18.keys()) {
            String id = Entities18.id(key);
            String translationKey = "entity." + key + ".name";
            Map<String, String> names = new LinkedHashMap<String, String>();
            names.put("en_us", name(I18n.translate(translationKey), translationKey, id));
            facts.add(new EntityTypeFacts(id, names, Entities18.gameGroup(key), Entities18.spawnable(key)));
        }
        EntityEntries.Result result = EntityEntries.build(Entities18.catalog(), facts, options, Entities18.VALUES);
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
            List<String> tabs = tabsByStack.get(key);
            entries.add(item(stack, true, tabs, Integer.valueOf(order)));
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

    /** The search tab's list, built as {@code CreativeInventoryScreen} builds it. */
    private static List<ItemStack> searchList() {
        List<ItemStack> list = new ArrayList<ItemStack>();
        for (Object element : Item.REGISTRY) {
            Item item = (Item) element;
            if (item != null && item.getCreativeModeTab() != null) {
                item.addToCreativeMenu(item, null, list);
            }
        }
        for (Enchantment enchantment : Enchantment.ALL) {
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
        if (block == Blocks.COMMAND_BLOCK || block == Blocks.BARRIER || item == Items.COMMAND_BLOCK_MINECART) {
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
        String key = enchantmentKeys.get(Integer.valueOf(entry.getShort("id")));
        if (key == null) {
            return false;
        }
        variantProps.put("enchantment", key);
        variantProps.put("level", Integer.valueOf(entry.getShort("lvl")));
        return true;
    }

    private void checkNbtRoundTrip(String id, ItemStack stack, String nbt) {
        try {
            NbtCompound parsed = SnbtParser.parse(nbt);
            if (!parsed.equals(stack.getNbt())) {
                log.log("warn", id + ": the tag " + nbt + " does not read back to the same tag");
            }
        } catch (Exception e) {
            log.log("warn", id + ": the tag " + nbt + " cannot be read back: " + e);
        }
    }

    /** Fills the hints of an item and tells whether its look comes from code (D-11, in doubt: true). */
    private static boolean itemHints(ItemStack stack, Map<String, Object> hints) {
        Minecraft mc = Minecraft.getInstance();
        Item item = stack.getItem();
        String special = null;
        BakedModel model = null;
        boolean tinted = false;
        try {
            model = mc.getItemRenderer().getModelShaper().getModel(stack);
            tinted = hasTint(model);
        } catch (RuntimeException e) {
            special = "model_error";
        }
        if (model != null && model.isCustomRenderer()) {
            special = "block_entity";
        } else if (item == Items.COMPASS) {
            special = "compass";
        } else if (item == Items.CLOCK) {
            special = "clock";
        }
        boolean glint = stack.hasEnchantmentGlint();
        hints.put("model", modelLocation(mc, stack));
        hints.put("texture", model == null ? null : spriteName(model.getParticleIcon()));
        hints.put("tinted", Boolean.valueOf(tinted));
        hints.put("special", special);
        hints.put("glint", Boolean.valueOf(glint));
        return special != null || tinted || glint;
    }

    /** The model the game registered for this stack ({@code minecraft:red_wool#inventory}), or null. */
    private static String modelLocation(Minecraft mc, ItemStack stack) {
        try {
            ItemModelShaperAccessor shaper = (ItemModelShaperAccessor) mc.getItemRenderer().getModelShaper();
            Object provider = shaper.mas$modelProviders().get(stack.getItem());
            Object location;
            if (provider != null) {
                location = ((ItemModelLocationProvider) provider).getModelLocation(stack);
            } else {
                int index = shaper.mas$index(stack.getItem(), shaper.mas$modelMetadata(stack));
                location = shaper.mas$modelLocations().get(Integer.valueOf(index));
            }
            return location == null ? null : location.toString();
        } catch (RuntimeException e) {
            return null;
        }
    }

    // ---- blocks --------------------------------------------------------------------------------

    private void blocks(List<RawEntry> entries) {
        for (Object element : Block.REGISTRY) {
            Block block = (Block) element;
            if (block == null || Assemblies18.coveredByPair(block)) {
                continue;
            }
            Assembly assembly = assemblies.match(block);
            if (assembly != null) {
                for (Assemblies18.Resolved resolved : assemblies.expand(assembly, block)) {
                    entries.add(assemblyEntry(block, resolved));
                }
            } else if (Item.byBlock(block) == null) {
                entries.add(defaultStateEntry(block));
            }
        }
    }

    private RawEntry defaultStateEntry(Block block) {
        BlockState state = block.defaultState();
        String id = BlockStates18.id(block);
        JsonObject data = new JsonObject();
        data.addProperty("state", BlockStates18.serialize(state));
        Map<String, String> names = new LinkedHashMap<String, String>();
        names.put("en_us", name(block.getName(), block.getTranslationKey() + ".name", id));
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        boolean codeDriven = blockHints(Collections.singletonList(state), hints);
        return blockEntry(id, Collections.<String, Object>emptyMap(), null, names, state, codeDriven, hints, data);
    }

    private RawEntry assemblyEntry(Block block, Assemblies18.Resolved resolved) {
        String id = BlockStates18.id(block);
        JsonObject data = new JsonObject();
        data.addProperty("assembly", resolved.assembly.name);
        data.addProperty("variant", resolved.fixedVariant);
        data.addProperty("state", BlockStates18.serialize(resolved.state));
        JsonArray parts = new JsonArray();
        List<BlockState> states = new ArrayList<BlockState>();
        for (Assemblies18.Part part : resolved.parts) {
            JsonObject json = new JsonObject();
            json.addProperty("state", BlockStates18.serialize(part.state));
            JsonArray offset = new JsonArray();
            offset.add(new JsonPrimitive(Integer.valueOf(part.dx)));
            offset.add(new JsonPrimitive(Integer.valueOf(part.dy)));
            offset.add(new JsonPrimitive(Integer.valueOf(part.dz)));
            json.add("offset", offset);
            parts.add(json);
            states.add(part.state);
        }
        data.add("parts", parts);
        Map<String, String> names = new LinkedHashMap<String, String>();
        if (block instanceof DoublePlantBlock) {
            // One block for six plants: the name of the plant is the name of its item stack.
            Item item = Item.byBlock(block);
            int meta = block.getMetadataFromState(resolved.state);
            String fallback = block.getTranslationKey() + ".name";
            names.put("en_us", item == null ? name(block.getName(), fallback, id)
                    : name(new ItemStack(item, 1, meta).getHoverName(), item.getTranslationKey(new ItemStack(item, 1,
                            meta)) + ".name", id + " (" + resolved.variantProps + ")"));
        } else {
            names.put("en_us", name(block.getName(), block.getTranslationKey() + ".name", id));
        }
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        boolean codeDriven = blockHints(states, hints);
        hints.put("assembly", resolved.assembly.name);
        return blockEntry(id, resolved.variantProps, resolved.fixedVariant, names, resolved.state, codeDriven, hints,
                data);
    }

    private static RawEntry blockEntry(String id, Map<String, Object> variantProps, String fixedVariant,
            Map<String, String> names, BlockState state, boolean codeDriven, Map<String, Object> hints,
            JsonObject data) {
        Block block = state.getBlock();
        List<String> traits = new ArrayList<String>();
        if (isPlant(block)) {
            traits.add("plant");
        }
        RawEntry.Legacy legacy;
        try {
            legacy = new RawEntry.Legacy(Block.getId(block), block.getMetadataFromState(state),
                    block.getTranslationKey());
        } catch (RuntimeException e) {
            // 1.8 refuses to give a metadata for a state that has none: no legacy identity then.
            legacy = null;
        }
        return new RawEntry("block", id, variantProps, fixedVariant, false, names, false, null, null, 0, traits,
                legacy, codeDriven, hints, data, null);
    }

    /** Hints of a block view; true when its look comes from code (D-11, in doubt: true). */
    private static boolean blockHints(List<BlockState> states, Map<String, Object> hints) {
        Minecraft mc = Minecraft.getInstance();
        String special = null;
        boolean tinted = false;
        String texture = null;
        for (BlockState state : states) {
            Block block = state.getBlock();
            int type = block.getRenderType();
            if (block instanceof LiquidBlock || type == 1) {
                special = "liquid";
            } else if (block instanceof ChestBlock || type == 2 || (type == -1 && block.hasBlockEntity())) {
                special = "block_entity";
            } else if (type == 3) {
                BakedModel model = mc.getBlockRenderDispatcher().getModelShaper().getModel(state);
                tinted |= hasTint(model);
                if (texture == null) {
                    texture = spriteName(model.getParticleIcon());
                }
            }
        }
        hints.put("texture", texture);
        hints.put("tinted", Boolean.valueOf(tinted));
        hints.put("special", special);
        return special != null || tinted;
    }

    // ---- shared --------------------------------------------------------------------------------

    static boolean isPlant(Block block) {
        return block instanceof PlantBlock || block instanceof AbstractLeavesBlock || block instanceof VineBlock
                || block instanceof CactusBlock || block instanceof SugarCaneBlock || block instanceof CocoaBlock;
    }

    static boolean hasTint(BakedModel model) {
        if (model == null) {
            return false;
        }
        if (anyTint(model.getQuads())) {
            return true;
        }
        for (Direction direction : Direction.values()) {
            if (anyTint(model.getQuads(direction))) {
                return true;
            }
        }
        return false;
    }

    private static boolean anyTint(List<?> quads) {
        if (quads != null) {
            for (Object quad : quads) {
                if (((BakedQuad) quad).hasTint()) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String spriteName(TextureAtlasSprite sprite) {
        return sprite == null ? null : sprite.getName();
    }

    /**
     * The name the game shows, or its translation key with a grouped warning when the game has no
     * text for it (1.8 then shows the key itself).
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
