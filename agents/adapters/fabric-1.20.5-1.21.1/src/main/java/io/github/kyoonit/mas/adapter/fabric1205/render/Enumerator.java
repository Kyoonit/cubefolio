package io.github.kyoonit.mas.adapter.fabric1205.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.catalog.Assembly;
import io.github.kyoonit.mas.catalog.CanonicalJson;
import io.github.kyoonit.mas.catalog.EntityCatalog;
import io.github.kyoonit.mas.catalog.EntityEntries;
import io.github.kyoonit.mas.catalog.EntityTypeFacts;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import it.unimi.dsi.fastutil.Hash;
import it.unimi.dsi.fastutil.objects.Object2IntMap;
import it.unimi.dsi.fastutil.objects.Object2IntOpenCustomHashMap;
import it.unimi.dsi.fastutil.objects.ObjectOpenCustomHashSet;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.renderer.block.model.ItemOverrides;
import net.minecraft.client.resources.language.ClientLanguage;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.locale.Language;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.contents.TranslatableContents;
import net.minecraft.resources.RegistryOps;
import net.minecraft.util.RandomSource;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.CreativeModeTabs;
import net.minecraft.world.item.Equipable;
import net.minecraft.world.item.GameMasterBlockItem;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.item.SpawnEggItem;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.EntityBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;

/**
 * What the game of this session (Minecraft 1.20.5 to 1.21.1) holds, read on the render thread, in the
 * same shape as the 26.x agent's enumeration.
 *
 * <h2>Items</h2>
 * The creative tabs are built as for a player with operator rights (the operator tab is listed).
 * Every stack of every category tab, in the order of the tabs and of their contents, then the
 * stacks that only the search tab shows (tab {@code minecraft:search}), then every item of the
 * registry that no tab shows ({@code creative.in: false}, rank null, the item's default stack).
 * The rank is the stack's position in the search tab, the game's full creative listing; a stack
 * that a tab shows but the search tab does not comes after it, in order of appearance. A stack
 * shown by several tabs gives one raw entry per tab: agents/common merges them.
 *
 * <p>{@code data.components} is the stack's component patch (1.20.5 replaced the item tag by item
 * components) as the game's codec writes it, in canonical JSON, which is enough to rebuild the exact
 * stack ({@link GameFacts#stack}); the variant properties come from that patch ({@link ItemVariantProps}:
 * {@code ComponentVariantProps} of agents/common, as in the 1.21.5-1.21.11 and 26.x agents, plus the
 * painting and name forms of these versions). Two stacks are the same creative stack when they have
 * the same item and components ({@code ItemStack.isSameItemSameComponents}, as the game's tabs).
 *
 * <h2>Blocks</h2>
 * In registry order: a block that an assembly of the catalog takes gives one entry per variant of
 * that assembly; otherwise a block without an item (its {@code asItem()} is air) gives its default
 * state. {@code data}: {@code {"state"}} or {@code {"assembly", "variant", "state"}}, the state
 * being the block itself (first part).
 *
 * <h2>Entities</h2>
 * Every registered entity type in registry order but the player (the game creates it from a
 * connection and a profile, never from the registry), with the facts agents/common needs
 * ({@code EntityTypeFacts}: group from the game's {@code MobCategory}, spawnable when the game has a
 * spawn egg for it), expanded into variants by {@code EntityEntries} with the family's
 * {@code catalog/entities.json} and the values {@link EntityVariants} reads from the game.
 *
 * <h2>Names</h2>
 * Display names come from the game's {@code en_us} language, loaded from its resources and set for
 * the time of the enumeration only. A missing translation keeps the key the game shows, with a
 * warning.
 *
 * <h2>Render hints (informative)</h2>
 * Items: {@code special} ({@code builtin} for a model drawn by code, the item renderer's custom
 * renderer path: chests, banners, shields, tridents, heads…), {@code tinted} (a quad of the model
 * takes the item colours), {@code animated} (a sprite of the model has several frames),
 * {@code overrides} (the model changes with the stack, the world or the player: compass, clock,
 * bow…), {@code glint}, {@code enabled}. Blocks: {@code blockstate}, {@code otherBlocks},
 * {@code special} (the block entity type drawn by a block entity renderer), {@code tinted}.
 */
final class Enumerator {
    static final String SEARCH_TAB = "minecraft:search";
    private static final int MAX_NAME_WARNINGS = 50;

    /** Two stacks are the same creative stack when they have the same item and components (as the game's tabs). */
    private static final Hash.Strategy<ItemStack> STACKS = new Hash.Strategy<>() {
        @Override
        public int hashCode(ItemStack stack) {
            return ItemStack.hashItemAndComponents(stack);
        }

        @Override
        public boolean equals(ItemStack a, ItemStack b) {
            return a == b || a != null && b != null && a.isEmpty() == b.isEmpty()
                    && ItemStack.isSameItemSameComponents(a, b);
        }
    };

    private final Assemblies assemblies;
    private final Consumer<String> warn;
    private int nameWarnings;

    Enumerator(Assemblies assemblies, Consumer<String> warn) {
        this.assemblies = assemblies;
        this.warn = warn;
    }

    /**
     * The entries of {@code kinds}; {@code entities} (the family's entity catalog) is required when
     * {@code kinds} holds {@code entity}.
     */
    List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants,
            EntityCatalog entities) throws RenderFailure {
        Minecraft mc = Minecraft.getInstance();
        if (!mc.isSameThread()) {
            throw new RenderFailure("game_error", "enumerate called outside the render thread");
        }
        if (mc.level == null) {
            throw new RenderFailure("game_error", "the studio world is not loaded");
        }
        Language previous = Language.getInstance();
        Language english = ClientLanguage.loadFrom(mc.getResourceManager(), List.of("en_us"), false);
        nameWarnings = 0;
        Language.inject(english);
        try {
            List<RawEntry> entries = new ArrayList<>();
            if (kinds.contains("item")) {
                items(mc, mc.level, english, includeVariants, entries);
            }
            if (kinds.contains("block")) {
                blocks(mc, english, includeVariants, entries);
            }
            if (kinds.contains("entity")) {
                entities(mc.level, english, entityVariants, entities, entries);
            }
            if (nameWarnings > MAX_NAME_WARNINGS) {
                warn.accept((nameWarnings - MAX_NAME_WARNINGS) + " more names without an en_us translation");
            }
            return entries;
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "enumeration failed: " + failure, failure);
        } finally {
            Language.inject(previous);
        }
    }

    // ---- entities -----------------------------------------------------------------------------

    private void entities(ClientLevel level, Language english, EntityVariantOptions options, EntityCatalog catalog,
            List<RawEntry> entries) throws RenderFailure {
        List<EntityTypeFacts> facts = new ArrayList<>();
        for (EntityType<?> type : BuiltInRegistries.ENTITY_TYPE) {
            String id = BuiltInRegistries.ENTITY_TYPE.getKey(type).toString();
            if (type == EntityType.PLAYER) {
                continue;
            }
            if (!type.isEnabled(level.enabledFeatures())) {
                warn.accept(id + " needs a feature flag the studio world does not enable: not listed");
                continue;
            }
            Map<String, String> names = Collections.singletonMap("en_us", name(type.getDescription(), english, id));
            boolean spawnable = SpawnEggItem.byId(type) != null;
            facts.add(new EntityTypeFacts(id, names, gameGroup(type.getCategory()), spawnable));
        }
        EntityEntries.Result result;
        try {
            result = EntityEntries.build(catalog, facts, options, new EntityVariants(level));
        } catch (IllegalArgumentException failure) {
            throw new RenderFailure("game_error", "the entity catalog of fabric-1.20.5-1.21.1 does not fit this game: "
                    + failure.getMessage(), failure);
        }
        result.reportWarnings(warn::accept);
        entries.addAll(result.entries);
    }

    /**
     * The group the game's spawn category gives ({@code MISC} says nothing: villagers, golems,
     * vehicles and projectiles all share it). The catalog's table wins over it.
     */
    private static String gameGroup(MobCategory category) {
        switch (category) {
            case MONSTER:
                return "monster";
            case CREATURE:
            case AMBIENT:
                return "animal";
            case AXOLOTLS:
            case UNDERGROUND_WATER_CREATURE:
            case WATER_CREATURE:
            case WATER_AMBIENT:
                return "aquatic";
            default:
                return null;
        }
    }

    // ---- items --------------------------------------------------------------------------------

    private void items(Minecraft mc, ClientLevel level, Language english, boolean includeVariants,
            List<RawEntry> entries) throws RenderFailure {
        CreativeModeTabs.tryRebuildTabContents(level.enabledFeatures(), true, level.registryAccess());
        RegistryOps<JsonElement> ops = GameFacts.jsonOps();
        Object2IntMap<ItemStack> ranks = new Object2IntOpenCustomHashMap<>(STACKS);
        for (ItemStack stack : CreativeModeTabs.searchTab().getDisplayItems()) {
            if (!ranks.containsKey(stack)) {
                ranks.put(stack, ranks.size());
            }
        }
        RandomSource random = RandomSource.create();
        Set<Item> listed = Collections.newSetFromMap(new IdentityHashMap<>());
        Map<String, String> firstComponents = new HashMap<>();
        for (CreativeModeTab tab : CreativeModeTabs.allTabs()) {
            if (tab.getType() != CreativeModeTab.Type.CATEGORY) {
                continue;
            }
            String tabId = BuiltInRegistries.CREATIVE_MODE_TAB.getKey(tab).toString();
            Set<ItemStack> shown = new ObjectOpenCustomHashSet<>(STACKS);
            shown.addAll(tab.getDisplayItems());
            List<ItemStack> occurrences = new ArrayList<>(tab.getDisplayItems());
            List<String> occurrenceTabs = new ArrayList<>(Collections.nCopies(occurrences.size(), tabId));
            for (ItemStack stack : tab.getSearchTabDisplayItems()) {
                if (!shown.contains(stack)) {
                    occurrences.add(stack);
                    occurrenceTabs.add(SEARCH_TAB);
                }
            }
            for (int i = 0; i < occurrences.size(); i++) {
                ItemStack stack = occurrences.get(i);
                JsonElement patch = GameFacts.encodePatch(stack, ops);
                String components = stack.getComponentsPatch().isEmpty() ? "" : CanonicalJson.of(patch);
                String id = GameFacts.itemId(stack.getItem());
                String first = firstComponents.putIfAbsent(id, components);
                if (!includeVariants && first != null && !first.equals(components)) {
                    continue;
                }
                int rank;
                if (ranks.containsKey(stack)) {
                    rank = ranks.getInt(stack);
                } else {
                    rank = ranks.size();
                    ranks.put(stack.copy(), rank);
                }
                listed.add(stack.getItem());
                entries.add(itemEntry(mc, level, english, random, stack, patch, components, true,
                        Collections.singletonList(occurrenceTabs.get(i)), rank));
            }
        }
        for (Item item : BuiltInRegistries.ITEM) {
            if (listed.contains(item)) {
                continue;
            }
            ItemStack stack = new ItemStack(item);
            JsonElement patch = GameFacts.encodePatch(stack, ops);
            String components = stack.getComponentsPatch().isEmpty() ? "" : CanonicalJson.of(patch);
            entries.add(itemEntry(mc, level, english, random, stack, patch, components, false,
                    Collections.<String>emptyList(), null));
        }
    }

    private RawEntry itemEntry(Minecraft mc, ClientLevel level, Language english, RandomSource random,
            ItemStack stack, JsonElement patch, String components, boolean creativeIn, List<String> tabs,
            Integer rank) {
        Item item = stack.getItem();
        String id = GameFacts.itemId(item);
        JsonObject data = new JsonObject();
        if (!components.isEmpty()) {
            data.addProperty("components", components);
        }
        Map<String, String> names = Collections.singletonMap("en_us", name(stack.getHoverName(), english, id));
        boolean isBlock = item instanceof BlockItem;
        Block block = isBlock ? ((BlockItem) item).getBlock() : null;

        List<String> traits = new ArrayList<>();
        if (block != null && GameFacts.isPlant(block)) {
            traits.add("plant");
        }
        if (stack.isDamageableItem()) {
            traits.add("damageable");
        }
        Equipable equipable = Equipable.get(stack);
        if (equipable != null && equipable.getEquipmentSlot().isArmor()) {
            traits.add("wearable");
        }
        if (item instanceof GameMasterBlockItem || tabs.contains("minecraft:op_blocks")) {
            traits.add("operator");
        }

        BakedModel model = mc.getItemRenderer().getModel(stack, level, mc.player, 0);
        boolean special = model.isCustomRenderer();
        boolean tinted = tinted(model, null, random);
        boolean animated = animated(model, null, random);
        boolean overrides = model.getOverrides() != ItemOverrides.EMPTY;
        boolean codeDriven = special || tinted || animated || overrides || block instanceof EntityBlock;

        Map<String, Object> hints = new LinkedHashMap<>();
        hints.put("special", special ? "builtin" : null);
        hints.put("tinted", tinted);
        hints.put("animated", animated);
        hints.put("overrides", overrides);
        hints.put("glint", stack.hasFoil());
        hints.put("enabled", item.isEnabled(level.enabledFeatures()));

        return new RawEntry("item", id, ItemVariantProps.of(patch), null, isBlock, names, creativeIn, tabs, rank,
                stack.isEmpty() ? 0 : stack.getMaxStackSize(), traits, null, codeDriven, hints, data, null);
    }

    /** Whether a quad of {@code model} takes the game's colours (item or block colours by tint index). */
    private static boolean tinted(BakedModel model, BlockState state, RandomSource random) {
        for (BakedQuad quad : quads(model, state, random)) {
            if (quad.isTinted()) {
                return true;
            }
        }
        return false;
    }

    /** Whether a sprite of {@code model} has several frames (the studio draws its first one). */
    private static boolean animated(BakedModel model, BlockState state, RandomSource random) {
        for (BakedQuad quad : quads(model, state, random)) {
            if (quad.getSprite().contents().getUniqueFrames().limit(2).count() > 1) {
                return true;
            }
        }
        return false;
    }

    private static List<BakedQuad> quads(BakedModel model, BlockState state, RandomSource random) {
        List<BakedQuad> quads = new ArrayList<>();
        for (Direction direction : Direction.values()) {
            random.setSeed(42L);
            quads.addAll(model.getQuads(state, direction, random));
        }
        random.setSeed(42L);
        quads.addAll(model.getQuads(state, null, random));
        return quads;
    }

    // ---- blocks -------------------------------------------------------------------------------

    private void blocks(Minecraft mc, Language english, boolean includeVariants, List<RawEntry> entries)
            throws RenderFailure {
        RandomSource random = RandomSource.create();
        for (Block block : BuiltInRegistries.BLOCK) {
            Assembly assembly = assemblies.match(block);
            if (assembly != null) {
                List<Assemblies.Choice> choices = assemblies.choices(assembly, block);
                if (!includeVariants && choices.size() > 1) {
                    choices = choices.subList(0, 1);
                }
                for (Assemblies.Choice choice : choices) {
                    List<BlockScene.Part> parts = assemblies.parts(assembly, block, choice);
                    JsonObject data = new JsonObject();
                    data.addProperty("assembly", assembly.name);
                    if (choice.key() == null) {
                        data.add("variant", JsonNull.INSTANCE);
                    } else {
                        data.addProperty("variant", choice.key());
                    }
                    data.addProperty("state", GameFacts.serialize(parts.get(0).state()));
                    entries.add(blockEntry(mc, random, english, block, choice.key(), parts, data));
                }
            } else if (block.asItem() == Items.AIR) {
                List<BlockScene.Part> parts = Collections.singletonList(
                        new BlockScene.Part(block.defaultBlockState(), 0, 0, 0));
                JsonObject data = new JsonObject();
                data.addProperty("state", GameFacts.serialize(block.defaultBlockState()));
                entries.add(blockEntry(mc, random, english, block, null, parts, data));
            }
        }
    }

    private RawEntry blockEntry(Minecraft mc, RandomSource random, Language english, Block block, String fixedVariant,
            List<BlockScene.Part> parts, JsonObject data) {
        String id = GameFacts.blockId(block);
        String special = null;
        boolean tinted = false;
        Set<String> blocks = new HashSet<>();
        for (BlockScene.Part part : parts) {
            BlockState state = part.state();
            if (special == null) {
                special = blockEntityDrawn(mc, state);
            }
            tinted |= tinted(mc.getBlockRenderer().getBlockModel(state), state, random);
            blocks.add(GameFacts.blockId(state.getBlock()));
        }
        boolean codeDriven = special != null || tinted || block instanceof EntityBlock;
        Map<String, Object> hints = new LinkedHashMap<>();
        hints.put("blockstate", id);
        if (blocks.size() > 1) {
            blocks.remove(id);
            hints.put("otherBlocks", String.join(",", new java.util.TreeSet<>(blocks)));
        }
        hints.put("special", special);
        hints.put("tinted", tinted);
        List<String> traits = GameFacts.isPlant(block) ? Collections.singletonList("plant") : Collections.<String>emptyList();
        Map<String, String> names = Collections.singletonMap("en_us", name(block.getName(), english, id));
        return new RawEntry("block", id, Collections.<String, Object>emptyMap(), fixedVariant, true, names, false,
                Collections.<String>emptyList(), null, 0, traits, null, codeDriven, hints, data, null);
    }

    /** The type of the block entity a renderer draws for {@code state}, or null. */
    private static String blockEntityDrawn(Minecraft mc, BlockState state) {
        if (!(state.getBlock() instanceof EntityBlock entityBlock)) {
            return null;
        }
        BlockEntity blockEntity = entityBlock.newBlockEntity(BlockScene.SCENE_POS, state);
        if (blockEntity == null || mc.getBlockEntityRenderDispatcher().getRenderer(blockEntity) == null) {
            return null;
        }
        return BuiltInRegistries.BLOCK_ENTITY_TYPE.getKey(blockEntity.getType()).toString();
    }

    // ---- names --------------------------------------------------------------------------------

    private String name(Component component, Language english, String id) {
        String text = component.getString();
        if (component.getContents() instanceof TranslatableContents translatable && !english.has(translatable.getKey())) {
            nameWarnings++;
            if (nameWarnings <= MAX_NAME_WARNINGS) {
                warn.accept("no en_us translation for " + translatable.getKey() + " (" + id + "): the name is \""
                        + text + "\"");
            }
        }
        if (text.isEmpty()) {
            warn.accept("the game gives " + id + " an empty name: its identifier is used");
            return id;
        }
        return text;
    }
}
