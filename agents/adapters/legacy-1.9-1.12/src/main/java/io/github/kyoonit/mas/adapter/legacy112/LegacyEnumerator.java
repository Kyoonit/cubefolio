package io.github.kyoonit.mas.adapter.legacy112;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import io.github.kyoonit.mas.adapter.legacy112.mixin.ItemModelShaperAccessor;
import io.github.kyoonit.mas.adapter.legacy112.mixin.ItemRendererAccessor;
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
import net.minecraft.client.render.block.RenderType;
import net.minecraft.client.resource.model.ItemModelLocationProvider;
import net.minecraft.client.resource.model.ItemOverrides;
import net.minecraft.client.world.color.ItemColors;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.entity.EquipmentSlot;
import net.minecraft.entity.living.mob.MobEntity;
import net.minecraft.item.BlockItem;
import net.minecraft.item.CreativeModeTab;
import net.minecraft.item.EnchantedBookItem;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.Items;
import net.minecraft.item.SpawnEggItem;
import net.minecraft.locale.I18n;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtList;
import net.minecraft.nbt.SnbtParser;
import net.minecraft.potion.Potion;
import net.minecraft.potion.PotionUtils;
import net.minecraft.resource.Identifier;
import net.minecraft.util.DefaultedList;
import net.minecraft.block.Blocks;
import net.minecraft.util.math.Direction;

/**
 * Reads the elements of Minecraft 1.12.2 (plan of wave 03, 2.2; wave 05) on the render thread.
 *
 * <ul>
 * <li>Items: the creative search list of the game ({@code CreativeInventoryScreen}: every registry
 * item through {@code addToCreativeMenu(SEARCH, list)}, enchanted books of every level included)
 * gives the order; the tabs other than search, inventory and the saved hotbars give
 * {@code creative.tabs}; every registry item with no stack there follows with
 * {@code creative.in: false} and meta 0. One entry per stack: {@code data {"meta": n}} (and
 * {@code "nbt"} in the game's SNBT when the stack has a tag), {@code variantProps {"meta": n}}, or,
 * for the stacks that only their tag tells apart (their meta is always 0): {@code {"potion"}}
 * (potions, splash and lingering potions, tipped arrows), {@code {"entity"}} (spawn eggs),
 * {@code {"enchantment", "level"}} (enchanted books); {@code legacy} with the numeric id, the meta
 * and the unlocalized name.</li>
 * <li>Blocks: the assemblies ({@link Assemblies112}), then the default state of each block that has
 * no item and no assembly ({@code data {"state": …}}).</li>
 * <li>Entities: every creatable type of the game's entity list ({@link Entities112}) and its variants
 * from {@code catalog/entities.json}, built by {@code EntityEntries} (wave 04).</li>
 * </ul>
 */
final class LegacyEnumerator {
    private final Assemblies112 assemblies;
    private final Log log;
    private final List<String> untranslated = new ArrayList<String>();

    interface Log {
        void log(String level, String message);
    }

    LegacyEnumerator(Assemblies112 assemblies, Log log) {
        this.assemblies = assemblies;
        this.log = log;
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
     * One entry per creatable type and variant ({@link Entities112}, {@code catalog/entities.json},
     * {@code EntityEntries}); the name is the game's {@code entity.<name>.name} text.
     */
    private void entities(List<RawEntry> entries, EntityVariantOptions options) {
        List<EntityTypeFacts> facts = new ArrayList<EntityTypeFacts>();
        for (String id : Entities112.keys()) {
            String translationKey = Entities112.translationKey(id);
            Map<String, String> names = new LinkedHashMap<String, String>();
            names.put("en_us", name(I18n.translate(translationKey), translationKey, id));
            facts.add(new EntityTypeFacts(id, names, Entities112.gameGroup(id), Entities112.spawnable(id)));
        }
        EntityEntries.Result result = EntityEntries.build(Entities112.catalog(), facts, options, Entities112.VALUES);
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
            // Search and inventory have no stacks of their own; the saved hotbars (1.12) hold the
            // player's choices, and their addItems throws.
            if (tab == null || tab == CreativeModeTab.SEARCH || tab == CreativeModeTab.INVENTORY
                    || tab == CreativeModeTab.HOTBAR) {
                continue;
            }
            DefaultedList<ItemStack> stacks = DefaultedList.ofNull();
            tab.addItems(stacks);
            for (ItemStack stack : stacks) {
                if (stack == null || stack.isEmpty()) {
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
        for (Item item : Item.REGISTRY) {
            if (item != null && !seen.contains(item)) {
                entries.add(item(new ItemStack(item, 1, 0), false, null, null));
            }
        }
    }

    /**
     * The search tab's list, built as {@code CreativeInventoryScreen} builds it in 1.12.2: every
     * registry item adds its stacks for the search tab (an item without a tab adds none; the
     * enchanted book adds every enchantment at every level).
     */
    private static List<ItemStack> searchList() {
        DefaultedList<ItemStack> list = DefaultedList.ofNull();
        for (Item item : Item.REGISTRY) {
            if (item != null) {
                item.addToCreativeMenu(CreativeModeTab.SEARCH, list);
            }
        }
        List<ItemStack> result = new ArrayList<ItemStack>(list.size());
        for (ItemStack stack : list) {
            if (stack != null && !stack.isEmpty()) {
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
        if (nbt == null || !tagVariant(stack, variantProps)) {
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
        // The game's own answer: the slot a mob or a player wears the stack in (head, chest, legs, feet).
        if (!stack.isEmpty() && MobEntity.getEquipmentSlot(stack).getType() == EquipmentSlot.Type.ARMOR) {
            traits.add("wearable");
        }
        if (block == Blocks.COMMAND_BLOCK || block == Blocks.REPEATING_COMMAND_BLOCK
                || block == Blocks.CHAIN_COMMAND_BLOCK || block == Blocks.STRUCTURE_BLOCK
                || block == Blocks.STRUCTURE_VOID || block == Blocks.BARRIER || item == Items.COMMAND_BLOCK_MINECART) {
            traits.add("operator");
        }
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        boolean codeDriven = itemHints(stack, hints);
        return new RawEntry("item", id, variantProps, null, item instanceof BlockItem, names, creativeIn, tabs, order,
                stack.isEmpty() ? 0 : stack.getMaxSize(), traits, new RawEntry.Legacy(Item.getId(item), meta, translationKey), codeDriven,
                hints, data, null);
    }

    /**
     * The variant of a stack that only its tag tells apart (meta 0), read back by the game's own
     * readers; false when the tag holds anything else, and the meta is then the variant.
     */
    private static boolean tagVariant(ItemStack stack, Map<String, Object> variantProps) {
        Item item = stack.getItem();
        NbtCompound tag = stack.getNbt();
        if (tag.getKeys().size() != 1) {
            return false;
        }
        if (item == Items.ENCHANTED_BOOK) {
            NbtList stored = EnchantedBookItem.getStoredEnchantments(stack);
            if (stored == null || stored.size() != 1) {
                return false;
            }
            NbtCompound entry = stored.getCompound(0);
            Enchantment enchantment = Enchantment.byId(entry.getShort("id"));
            Identifier key = enchantment == null ? null : Enchantment.REGISTRY.getKey(enchantment);
            if (key == null) {
                return false;
            }
            variantProps.put("enchantment", key.toString());
            variantProps.put("level", Integer.valueOf(entry.getShort("lvl")));
            return true;
        }
        if (item == Items.POTION || item == Items.SPLASH_POTION || item == Items.LINGERING_POTION
                || item == Items.TIPPED_ARROW) {
            Identifier key = Potion.REGISTRY.getKey(PotionUtils.getPotion(stack));
            if (!tag.contains("Potion") || key == null) {
                return false;
            }
            variantProps.put("potion", key.toString());
            return true;
        }
        if (item == Items.SPAWN_EGG) {
            Identifier type = SpawnEggItem.readTypeFromNbt(stack);
            if (type == null) {
                return false;
            }
            variantProps.put("entity", type.toString());
            return true;
        }
        return false;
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
            // The model the slot draws: the item's model, its overrides resolved for no entity.
            model = mc.getItemRenderer().getModel(stack, null, null);
            tinted = itemTinted(model, stack);
        } catch (RuntimeException e) {
            special = "model_error";
        }
        if (model != null && model.isCustomRenderer()) {
            special = "block_entity";
        } else if (item == Items.COMPASS) {
            special = "compass";
        } else if (item == Items.CLOCK) {
            special = "clock";
        } else if (mc.getItemRenderer().getModelShaper().getModel(stack).getItemOverrides() != ItemOverrides.EMPTY) {
            // Model overrides chosen by code (bow pull, shield blocking, broken elytra...). Every item
            // of 1.9+ has properties (lefthanded, cooldown): only a model with overrides counts.
            special = "overrides";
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
        for (Block block : Block.REGISTRY) {
            if (block == null || Assemblies112.coveredByPair(block)) {
                continue;
            }
            Assembly assembly = assemblies.match(block);
            if (assembly != null) {
                for (Assemblies112.Resolved resolved : assemblies.expand(assembly, block)) {
                    entries.add(assemblyEntry(block, resolved));
                }
            } else if (Item.byBlock(block) == Items.AIR) {
                // No item of its own (Item.byBlock answers the air item since 1.11).
                entries.add(defaultStateEntry(block));
            }
        }
    }

    private RawEntry defaultStateEntry(Block block) {
        BlockState state = block.defaultState();
        String id = BlockStates112.id(block);
        JsonObject data = new JsonObject();
        data.addProperty("state", BlockStates112.serialize(state));
        Map<String, String> names = new LinkedHashMap<String, String>();
        names.put("en_us", name(block.getName(), block.getTranslationKey() + ".name", id));
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        boolean codeDriven = blockHints(Collections.singletonList(state), hints);
        return blockEntry(id, Collections.<String, Object>emptyMap(), null, names, state, codeDriven, hints, data);
    }

    private RawEntry assemblyEntry(Block block, Assemblies112.Resolved resolved) {
        String id = BlockStates112.id(block);
        JsonObject data = new JsonObject();
        data.addProperty("assembly", resolved.assembly.name);
        data.addProperty("variant", resolved.fixedVariant);
        data.addProperty("state", BlockStates112.serialize(resolved.state));
        JsonArray parts = new JsonArray();
        List<BlockState> states = new ArrayList<BlockState>();
        for (Assemblies112.Part part : resolved.parts) {
            JsonObject json = new JsonObject();
            json.addProperty("state", BlockStates112.serialize(part.state));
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
            // The game refuses to give a metadata for a state that has none: no legacy identity then.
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
            RenderType type = block.getRenderType(state);
            if (block instanceof LiquidBlock || type == RenderType.LIQUID) {
                special = "liquid";
            } else if (block instanceof ChestBlock || type == RenderType.ENTITYBLOCK_ANIMATED
                    || (type == RenderType.INVISIBLE && block.hasBlockEntity())) {
                special = "block_entity";
            } else if (type == RenderType.MODEL) {
                BakedModel model = mc.getBlockRenderDispatcher().getModelShaper().getModel(state);
                tinted |= hasTint(model, state);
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

    static boolean hasTint(BakedModel model, BlockState state) {
        if (model == null) {
            return false;
        }
        if (anyTint(model.getQuads(state, null, 0L))) {
            return true;
        }
        for (Direction direction : Direction.values()) {
            if (anyTint(model.getQuads(state, direction, 0L))) {
                return true;
            }
        }
        return false;
    }

    /**
     * True when the slot draws a quad of the item's model in a colour: generated item models give
     * every layer a tint index, but only the items with a colour provider are tinted (the renderer
     * multiplies by {@code ItemColors.get(stack, tintIndex)} unless it is -1).
     */
    private static boolean itemTinted(BakedModel model, ItemStack stack) {
        if (model == null) {
            return false;
        }
        ItemColors colors = ((ItemRendererAccessor) Minecraft.getInstance().getItemRenderer()).mas$colors();
        if (anyItemTint(model.getQuads(null, null, 0L), colors, stack)) {
            return true;
        }
        for (Direction direction : Direction.values()) {
            if (anyItemTint(model.getQuads(null, direction, 0L), colors, stack)) {
                return true;
            }
        }
        return false;
    }

    private static boolean anyItemTint(List<?> quads, ItemColors colors, ItemStack stack) {
        if (quads != null) {
            for (Object quad : quads) {
                BakedQuad baked = (BakedQuad) quad;
                if (baked.hasTint() && colors.get(stack, baked.getTintIndex()) != -1) {
                    return true;
                }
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
            String code = Minecraft.getInstance().getLanguageManager().getLanguage().getCode();
            // Lower case since 1.11: en_us.
            return "en_us".equalsIgnoreCase(code);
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
