package io.github.kyoonit.mas.adapter.legacy114;

import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import io.github.kyoonit.mas.adapter.legacy114.mixin.ItemRendererAccessor;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.catalog.Assembly;
import io.github.kyoonit.mas.catalog.EntityEntries;
import io.github.kyoonit.mas.catalog.EntityTypeFacts;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import net.minecraft.block.Block;
import net.minecraft.block.CactusBlock;
import net.minecraft.block.ChorusFlowerBlock;
import net.minecraft.block.ChorusPlantBlock;
import net.minecraft.block.CocoaBlock;
import net.minecraft.block.KelpBlock;
import net.minecraft.block.KelpPlantBlock;
import net.minecraft.block.PlantBlock;
import net.minecraft.block.SugarCaneBlock;
import net.minecraft.block.VineBlock;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.entity.BlockEntityProvider;
import net.minecraft.block.entity.BlockEntityType;
import net.minecraft.block.state.BlockState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.entity.BlockEntityRenderDispatcher;
import net.minecraft.client.render.model.block.BakedModel;
import net.minecraft.client.render.model.block.BakedQuad;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import net.minecraft.client.resource.language.I18n;
import net.minecraft.client.resource.model.ItemOverrides;
import net.minecraft.client.world.color.ItemColors;
import net.minecraft.entity.EntityType;
import net.minecraft.entity.EquipmentSlot;
import net.minecraft.entity.living.mob.MobEntity;
import net.minecraft.item.BlockItem;
import net.minecraft.item.CreativeModeTab;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.Items;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtElement;
import net.minecraft.nbt.NbtList;
import net.minecraft.nbt.SnbtParser;
import net.minecraft.resource.Identifier;
import net.minecraft.text.Text;
import net.minecraft.text.TranslatableText;
import net.minecraft.util.DefaultedList;
import net.minecraft.util.math.Direction;

/**
 * What the game of this session (Minecraft 1.13 or 1.14) holds, read on the render thread, in the
 * shape of the {@code fabric-1.15-1.16} enumeration (the flattened game: identifiers, block states
 * and item tags, no metadata).
 *
 * <ul>
 * <li>Items: the creative listing built as the game builds it ({@code Minecraft}'s search tree: every
 * registry item adds its stacks for the search tab; each category tab's list,
 * {@code CreativeModeTab.addItems}; the hotbar, inventory and search tabs are not categories). Every
 * stack of the search list in its order (its rank), then the stacks only a category tab shows, then
 * every registry item no tab shows ({@code creative.in: false}, its default stack). A stack's tabs
 * are the category tabs that show it, named as the game names them ({@code buildingBlocks}…), or
 * {@code search} when only the search tab shows it. {@code data.nbt}: the stack's tag in the game's
 * SNBT, keys sorted, when it differs from a new stack's tag; {@code variantProps} read from that tag
 * ({@link VariantProps}).</li>
 * <li>Blocks: in registry order, a block that an assembly of the catalog takes gives one entry per
 * variant ({@code data}: {@code assembly}, {@code variant}, {@code state}, {@code parts}: every
 * block of the view with its offset, as the game places them); a block without an item gives its
 * default state ({@code data.state}).</li>
 * <li>Entities: every registered type but the player ({@link Entities114}) and its variants from the
 * family's {@code catalog/entities.json} of this version, built by {@code EntityEntries}.</li>
 * </ul>
 */
final class LegacyEnumerator {
    static final String SEARCH_TAB = "search";
    private static final String ENGLISH = "en_us";
    private static final int MAX_NAME_WARNINGS = 50;
    /** A compound key the game writes without quotes ({@code NbtCompound}'s simple key pattern). */
    private static final Pattern SIMPLE_KEY = Pattern.compile("[A-Za-z0-9._+-]+");
    /** Items only an operator may use: the command and structure blocks, the barrier, the jigsaw (1.14). */
    private static final Set<String> OPERATOR_ITEMS = new HashSet<String>(Arrays.asList("minecraft:command_block",
            "minecraft:repeating_command_block", "minecraft:chain_command_block", "minecraft:structure_block",
            "minecraft:structure_void", "minecraft:barrier", "minecraft:command_block_minecart", "minecraft:jigsaw"));

    private final Assemblies114 assemblies;
    private final Log log;
    private int nameWarnings;

    interface Log {
        void log(String level, String message);
    }

    LegacyEnumerator(Assemblies114 assemblies, Log log) {
        this.assemblies = assemblies;
        this.log = log;
    }

    List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants) {
        Minecraft mc = Minecraft.getInstance();
        if (mc.world == null) {
            throw new IllegalStateException("the studio world is not loaded");
        }
        nameWarnings = 0;
        if (!englishLoaded()) {
            log.log("warn", "the game's language is not en_us: every name is its translation key");
        }
        List<RawEntry> entries = new ArrayList<RawEntry>();
        if (kinds.contains("item")) {
            items(mc, includeVariants, entries);
        }
        if (kinds.contains("block")) {
            blocks(mc, includeVariants, entries);
        }
        if (kinds.contains("entity")) {
            entities(mc, entityVariants == null ? EntityVariantOptions.DEFAULTS : entityVariants, entries);
        }
        if (nameWarnings > MAX_NAME_WARNINGS) {
            log.log("warn", (nameWarnings - MAX_NAME_WARNINGS) + " more names without an en_us translation");
        }
        for (String warning : assemblies.warnings()) {
            log.log("warn", warning);
        }
        return entries;
    }

    // ---- entities ------------------------------------------------------------------------------

    private void entities(Minecraft mc, EntityVariantOptions options, List<RawEntry> entries) {
        List<EntityTypeFacts> facts = new ArrayList<EntityTypeFacts>();
        for (EntityType<?> type : Entities114.types()) {
            String id = Entities114.id(type);
            Map<String, String> names = Collections.singletonMap(ENGLISH, name(GameRegistries.entityTypeName(type), id));
            facts.add(new EntityTypeFacts(id, names, GameCalls.gameGroup(type), Entities114.spawnable(type)));
        }
        EntityEntries.Result result;
        try {
            result = EntityEntries.build(Entities114.catalog(), facts, options, new EntityVariants(mc.world));
        } catch (IllegalArgumentException failure) {
            throw new IllegalStateException("the entity catalog of legacy-1.13-1.14 does not fit this game: "
                    + failure.getMessage(), failure);
        }
        for (String warning : result.warnings) {
            log.log("warn", warning);
        }
        entries.addAll(result.entries);
    }

    // ---- items ---------------------------------------------------------------------------------

    private void items(Minecraft mc, boolean includeVariants, List<RawEntry> entries) {
        // The search tab's list, as the game builds its search tree.
        DefaultedList<ItemStack> searchList = DefaultedList.ofNull();
        for (Item item : GameRegistries.items()) {
            item.addToCreativeMenu(CreativeModeTab.SEARCH, searchList);
        }
        Set<String> inSearch = new HashSet<String>();
        for (ItemStack stack : searchList) {
            inSearch.add(stackKey(stack));
        }
        // The category tabs, in the game's order.
        Map<String, List<String>> tabsByStack = new HashMap<String, List<String>>();
        List<ItemStack> tabOnly = new ArrayList<ItemStack>();
        for (CreativeModeTab tab : CreativeModeTab.ALL) {
            if (tab == null || tab == CreativeModeTab.SEARCH || tab == CreativeModeTab.HOTBAR
                    || tab == CreativeModeTab.INVENTORY) {
                continue;
            }
            DefaultedList<ItemStack> shown = DefaultedList.ofNull();
            tab.addItems(shown);
            for (ItemStack stack : shown) {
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
        Random random = new Random();
        Set<Item> listed = Collections.newSetFromMap(new IdentityHashMap<Item, Boolean>());
        Set<String> emitted = new HashSet<String>();
        int rank = 0;
        List<ItemStack> creative = new ArrayList<ItemStack>(searchList);
        creative.addAll(tabOnly);
        for (ItemStack stack : creative) {
            if (stack == null || stack.isEmpty()) {
                continue;
            }
            String key = stackKey(stack);
            if (!emitted.add(key)) {
                continue;
            }
            int order = rank++;
            if (!includeVariants && listed.contains(stack.getItem())) {
                continue;
            }
            listed.add(stack.getItem());
            List<String> tabs = tabsByStack.get(key);
            if (tabs == null) {
                tabs = Collections.singletonList(SEARCH_TAB);
            }
            entries.add(itemEntry(mc, random, stack, true, tabs, Integer.valueOf(order)));
        }
        for (Item item : GameRegistries.items()) {
            if (!listed.contains(item)) {
                entries.add(itemEntry(mc, random, new ItemStack(item), false, Collections.<String>emptyList(), null));
            }
        }
    }

    private RawEntry itemEntry(Minecraft mc, Random random, ItemStack stack, boolean creativeIn, List<String> tabs,
            Integer rank) {
        Item item = stack.getItem();
        String id = itemId(item);
        String nbt = nbt(stack);
        JsonObject data = new JsonObject();
        if (nbt != null) {
            checkNbtRoundTrip(id, stack, nbt);
            data.addProperty("nbt", nbt);
        }
        Map<String, String> names = Collections.singletonMap(ENGLISH, name(stack.getHoverName(), id));
        boolean isBlock = item instanceof BlockItem;
        Block block = isBlock ? ((BlockItem) item).getBlock() : null;

        List<String> traits = new ArrayList<String>();
        if (block != null && isPlant(block)) {
            traits.add("plant");
        }
        if (stack.isDamageable()) {
            traits.add("damageable");
        }
        // The game's own answer: the slot a mob or a player wears the stack in (head, chest, legs, feet).
        if (MobEntity.getEquipmentSlot(stack).getType() == EquipmentSlot.Type.ARMOR) {
            traits.add("wearable");
        }
        if (OPERATOR_ITEMS.contains(id)) {
            traits.add("operator");
        }

        // The model the studio draws (renderGuiItem): overrides resolved without a world or an entity.
        BakedModel model = mc.getItemRenderer().getModel(stack, null, null);
        BakedModel registered = mc.getItemRenderer().getModelShaper().getModel(stack);
        boolean special = model.isCustomRenderer();
        boolean tinted = itemTinted(model, stack, random);
        boolean animated = animated(model, null, random);
        boolean overrides = registered.getItemOverrides() != ItemOverrides.EMPTY;
        boolean glint = stack.hasEnchantmentGlint();
        boolean codeDriven = special || tinted || animated || overrides || glint
                || block instanceof BlockEntityProvider;

        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        Object location = mc.getItemRenderer().getModelShaper().modelLocations.get(Item.getId(item));
        hints.put("model", location == null ? null : location.toString());
        hints.put("texture", spriteName(model.getParticleIcon()));
        hints.put("special", special ? "builtin" : null);
        hints.put("tinted", Boolean.valueOf(tinted));
        hints.put("animated", Boolean.valueOf(animated));
        hints.put("overrides", Boolean.valueOf(overrides));
        hints.put("glint", Boolean.valueOf(glint));

        return new RawEntry("item", id, VariantProps.of(nbt == null ? null : stack.getNbt()), null, isBlock, names,
                creativeIn, tabs, rank, stack.isEmpty() ? 0 : stack.getMaxSize(), traits, null, codeDriven, hints, data,
                null);
    }

    /**
     * The tag of {@code stack} when it differs from the tag of a new stack of its item (damageable
     * items start with {@code {Damage:0}}): null when the stack is its item's default. Written as
     * {@link #snbt} writes it, keys sorted, so the text is stable.
     */
    static String nbt(ItemStack stack) {
        NbtCompound tag = stack.getNbt();
        NbtCompound initial = new ItemStack(stack.getItem()).getNbt();
        if (tag == null || tag.isEmpty() || tag.equals(initial)) {
            return null;
        }
        return snbt(tag);
    }

    /**
     * {@code tag} in the game's SNBT syntax, as {@code NbtCompound.toString} writes it but with the
     * keys of every compound sorted (the game follows the order of a hash map, which depends on how
     * the tag was built). The game's {@code SnbtParser} reads it back to the same tag.
     */
    static String snbt(NbtElement tag) {
        if (tag instanceof NbtCompound) {
            NbtCompound compound = (NbtCompound) tag;
            StringBuilder text = new StringBuilder("{");
            for (String key : new TreeSet<String>(compound.getKeys())) {
                if (text.length() != 1) {
                    text.append(',');
                }
                text.append(SIMPLE_KEY.matcher(key).matches() ? key : quoted(key)).append(':')
                        .append(snbt(compound.get(key)));
            }
            return text.append('}').toString();
        }
        if (tag instanceof NbtList) {
            NbtList list = (NbtList) tag;
            StringBuilder text = new StringBuilder("[");
            for (int i = 0; i < list.size(); i++) {
                if (i > 0) {
                    text.append(',');
                }
                text.append(snbt(list.get(i)));
            }
            return text.append(']').toString();
        }
        return String.valueOf(tag);
    }

    /** A key written in double quotes, as the game quotes a key that is not simple. */
    private static String quoted(String key) {
        return "\"" + key.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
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

    /**
     * True when the slot draws a quad of the item's model in a colour: generated item models give
     * every layer a tint index, but only the items with a colour provider are tinted (the renderer
     * multiplies by {@code ItemColors.get(stack, tintIndex)} unless it is -1).
     */
    private static boolean itemTinted(BakedModel model, ItemStack stack, Random random) {
        ItemColors colors = ((ItemRendererAccessor) Minecraft.getInstance().getItemRenderer()).mas$colors();
        for (BakedQuad quad : quads(model, null, random)) {
            if (quad.hasTint() && colors.get(stack, quad.getTintIndex()) != -1) {
                return true;
            }
        }
        return false;
    }

    // ---- blocks --------------------------------------------------------------------------------

    private void blocks(Minecraft mc, boolean includeVariants, List<RawEntry> entries) {
        Random random = new Random();
        for (Block block : GameRegistries.blocks()) {
            Assembly assembly = assemblies.match(block);
            if (assembly != null) {
                List<Assemblies114.Choice> choices = assemblies.choices(assembly, block);
                if (!includeVariants && choices.size() > 1) {
                    choices = choices.subList(0, 1);
                }
                for (Assemblies114.Choice choice : choices) {
                    List<Assemblies114.Part> parts = assemblies.parts(assembly, block, choice);
                    JsonObject data = new JsonObject();
                    data.addProperty("assembly", assembly.name);
                    if (choice.key == null) {
                        data.add("variant", JsonNull.INSTANCE);
                    } else {
                        data.addProperty("variant", choice.key);
                    }
                    data.addProperty("state", BlockStates114.serialize(parts.get(0).state));
                    JsonArray list = new JsonArray();
                    for (Assemblies114.Part part : parts) {
                        JsonObject json = new JsonObject();
                        json.addProperty("state", BlockStates114.serialize(part.state));
                        JsonArray offset = new JsonArray();
                        offset.add(new JsonPrimitive(Integer.valueOf(part.dx)));
                        offset.add(new JsonPrimitive(Integer.valueOf(part.dy)));
                        offset.add(new JsonPrimitive(Integer.valueOf(part.dz)));
                        json.add("offset", offset);
                        list.add(json);
                    }
                    data.add("parts", list);
                    entries.add(blockEntry(mc, random, block, choice.key, parts, data));
                }
            } else if (block.asItem() == Items.AIR) {
                JsonObject data = new JsonObject();
                data.addProperty("state", BlockStates114.serialize(block.defaultState()));
                entries.add(blockEntry(mc, random, block, null,
                        Collections.singletonList(new Assemblies114.Part(block.defaultState(), 0, 0, 0)), data));
            }
        }
    }

    private RawEntry blockEntry(Minecraft mc, Random random, Block block, String fixedVariant,
            List<Assemblies114.Part> parts, JsonObject data) {
        String id = BlockStates114.id(block);
        String special = null;
        boolean tinted = false;
        Set<String> blocks = new TreeSet<String>();
        for (Assemblies114.Part part : parts) {
            BlockState state = part.state;
            if (special == null) {
                special = blockEntityDrawn(mc, state);
            }
            tinted |= blockTinted(mc.getBlockRenderDispatcher().getModel(state), state, random);
            blocks.add(BlockStates114.id(state.getBlock()));
        }
        boolean codeDriven = special != null || tinted || block instanceof BlockEntityProvider;
        Map<String, Object> hints = new LinkedHashMap<String, Object>();
        hints.put("blockstate", id);
        if (blocks.size() > 1) {
            blocks.remove(id);
            StringBuilder others = new StringBuilder();
            for (String other : blocks) {
                if (others.length() > 0) {
                    others.append(',');
                }
                others.append(other);
            }
            hints.put("otherBlocks", others.toString());
        }
        hints.put("special", special);
        hints.put("tinted", Boolean.valueOf(tinted));
        List<String> traits = isPlant(block) ? Collections.singletonList("plant") : Collections.<String>emptyList();
        Map<String, String> names = Collections.singletonMap(ENGLISH, name(block.getName(), id));
        return new RawEntry("block", id, Collections.<String, Object>emptyMap(), fixedVariant, true, names, false,
                Collections.<String>emptyList(), null, 0, traits, null, codeDriven, hints, data, null);
    }

    /** The type of the block entity a renderer draws for {@code state}, or null. */
    private static String blockEntityDrawn(Minecraft mc, BlockState state) {
        if (!(state.getBlock() instanceof BlockEntityProvider)) {
            return null;
        }
        BlockEntity blockEntity = ((BlockEntityProvider) state.getBlock()).createBlockEntity(mc.world);
        if (blockEntity == null || BlockEntityRenderDispatcher.INSTANCE.getRenderer(blockEntity) == null) {
            return null;
        }
        Identifier type = BlockEntityType.getKey(blockEntity.getType());
        return type == null ? null : type.toString();
    }

    private static boolean blockTinted(BakedModel model, BlockState state, Random random) {
        if (model == null) {
            return false;
        }
        for (BakedQuad quad : quads(model, state, random)) {
            if (quad.hasTint()) {
                return true;
            }
        }
        return false;
    }

    // ---- shared --------------------------------------------------------------------------------

    /** Whether a sprite of {@code model} has several frames (the studio draws its first one). */
    private static boolean animated(BakedModel model, BlockState state, Random random) {
        for (BakedQuad quad : quads(model, state, random)) {
            TextureAtlasSprite sprite = quad.getSprite();
            if (sprite != null && sprite.getFrameCount() > 1) {
                return true;
            }
        }
        return false;
    }

    private static List<BakedQuad> quads(BakedModel model, BlockState state, Random random) {
        List<BakedQuad> quads = new ArrayList<BakedQuad>();
        for (Direction direction : Direction.values()) {
            random.setSeed(42L);
            quads.addAll(model.getQuads(state, direction, random));
        }
        random.setSeed(42L);
        quads.addAll(model.getQuads(state, null, random));
        return quads;
    }

    /**
     * Plants for classification (ASSET_FORMAT.md, A.3), as {@code fabric-1.15-1.16} counts them:
     * vegetation ({@code PlantBlock}: flowers, saplings, grass, seagrass, crops, stems, tall
     * plants…), cacti, cane, vines, chorus, cocoa, kelp, and bamboo (1.14); not leaves.
     */
    static boolean isPlant(Block block) {
        return block instanceof PlantBlock || block instanceof CactusBlock || block instanceof SugarCaneBlock
                || block instanceof VineBlock || block instanceof ChorusPlantBlock || block instanceof ChorusFlowerBlock
                || block instanceof CocoaBlock || block instanceof KelpBlock || block instanceof KelpPlantBlock
                || GameCalls.isVariantPlant(block);
    }

    private static String itemId(Item item) {
        return GameRegistries.itemId(item).toString();
    }

    private static String spriteName(TextureAtlasSprite sprite) {
        return sprite == null ? null : String.valueOf(sprite.getName());
    }

    /** A creative stack's identity: its item and its tag (keys sorted). */
    private static String stackKey(ItemStack stack) {
        return itemId(stack.getItem()) + "\u0000" + (stack.getNbt() == null ? "" : snbt(stack.getNbt()));
    }

    // ---- names ---------------------------------------------------------------------------------

    /**
     * The name the game shows. A text whose translation the game lacks shows its key: kept as the
     * game shows it, with a warning (the first {@value #MAX_NAME_WARNINGS}).
     */
    private String name(Text component, String id) {
        String text = component.getString();
        boolean missing = !englishLoaded() || component instanceof TranslatableText
                && !I18n.hasTranslation(((TranslatableText) component).getKey());
        if (missing) {
            nameWarnings++;
            if (nameWarnings <= MAX_NAME_WARNINGS) {
                log.log("warn", "no en_us translation for " + id + ": the name is \"" + text + "\"");
            }
        }
        if (text.trim().isEmpty()) {
            log.log("warn", "the game gives " + id + " an empty name: its identifier is used");
            return id;
        }
        return text;
    }

    private static boolean englishLoaded() {
        try {
            return ENGLISH.equalsIgnoreCase(Minecraft.getInstance().getLanguageManager().getLanguage().getCode());
        } catch (RuntimeException e) {
            return false;
        }
    }
}
