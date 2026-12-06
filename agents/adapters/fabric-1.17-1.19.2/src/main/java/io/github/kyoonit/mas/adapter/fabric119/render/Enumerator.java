package io.github.kyoonit.mas.adapter.fabric119.render;

import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import io.github.kyoonit.mas.adapter.fabric119.GameCalls;
import io.github.kyoonit.mas.adapter.fabric119.mixin.CreativeModeTabAccessor;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.catalog.Assembly;
import io.github.kyoonit.mas.catalog.EntityCatalog;
import io.github.kyoonit.mas.catalog.EntityEntries;
import io.github.kyoonit.mas.catalog.EntityTypeFacts;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Consumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.renderer.block.model.ItemOverrides;
import net.minecraft.client.resources.language.ClientLanguage;
import net.minecraft.client.resources.language.LanguageInfo;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.core.NonNullList;
import net.minecraft.core.Registry;
import net.minecraft.locale.Language;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.MobCategory;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.CreativeModeTab;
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
 * What the game of this session (Minecraft 1.17 to 1.19.2) holds, read on the render thread, in the
 * same shape as the other agents' enumerations.
 *
 * <h2>Items</h2>
 * The creative listing before the 1.19.3 overhaul is built as the game builds it: the search tab's
 * list ({@code Minecraft.createSearchTrees}: every registry item adds its stacks for the search tab),
 * and each category tab's list ({@code CreativeModeTab.fillItemList}; the hotbar, inventory and
 * search tabs are not categories). Every stack of the search list, in its order (its rank), then the
 * stacks that a category tab shows but the search list does not (rank after the search list, in
 * order of appearance), then every item of the registry that no tab shows ({@code creative.in:
 * false}, rank null, the item's default stack). A stack's tabs are the category tabs that show it,
 * named as the game names them ({@code buildingBlocks}, {@code decorations}…, the names of the 1.12
 * and 1.16 agents: these versions have no tab identifiers yet), or {@code search} when only the search
 * tab shows it (an enchanted book below its maximum level).
 *
 * <p>{@code data.nbt} is the stack's tag (no item components yet) as the game's SNBT writer writes it,
 * keys sorted, when it differs from a new stack's tag: enough to rebuild the exact stack
 * ({@link GameFacts#stack}). Two stacks are the same creative stack when they have the same item and
 * tag.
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
 * bow…), {@code glint}. Blocks: {@code blockstate}, {@code otherBlocks}, {@code special} (the block
 * entity type drawn by a block entity renderer), {@code tinted}.
 */
final class Enumerator {
    static final String SEARCH_TAB = "search";
    private static final String ENGLISH = "en_us";
    private static final int MAX_NAME_WARNINGS = 50;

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
        LanguageInfo englishInfo = mc.getLanguageManager().getLanguage(ENGLISH);
        if (englishInfo == null) {
            throw new RenderFailure("game_error", "the game's resources declare no " + ENGLISH + " language");
        }
        Language previous = Language.getInstance();
        Language english = ClientLanguage.loadFrom(mc.getResourceManager(), Collections.singletonList(englishInfo));
        nameWarnings = 0;
        Language.inject(english);
        try {
            List<RawEntry> entries = new ArrayList<>();
            if (kinds.contains("item")) {
                items(mc, english, includeVariants, entries);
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
        for (EntityType<?> type : Registry.ENTITY_TYPE) {
            String id = Registry.ENTITY_TYPE.getKey(type).toString();
            if (type == EntityType.PLAYER) {
                continue;
            }
            Map<String, String> names = Collections.singletonMap(ENGLISH, name(type.getDescription(), english, id));
            boolean spawnable = SpawnEggItem.byId(type) != null;
            facts.add(new EntityTypeFacts(id, names, gameGroup(type.getCategory()), spawnable));
        }
        EntityEntries.Result result;
        try {
            result = EntityEntries.build(catalog, facts, options, new EntityVariants(level));
        } catch (IllegalArgumentException failure) {
            throw new RenderFailure("game_error", "the entity catalog of fabric-1.17-1.19.2 does not fit this game: "
                    + failure.getMessage(), failure);
        }
        result.reportWarnings(warn::accept);
        entries.addAll(result.entries);
    }

    /**
     * The group the game's spawn category gives ({@code misc} says nothing: villagers, golems,
     * vehicles and projectiles all share it). The catalog's table wins over it. Read by the category's
     * name: {@code axolotls} only exists from 1.18 on.
     */
    private static String gameGroup(MobCategory category) {
        return switch (category.getName()) {
            case "monster" -> "monster";
            case "creature", "ambient" -> "animal";
            case "axolotls", "underground_water_creature", "water_creature", "water_ambient" -> "aquatic";
            default -> null;
        };
    }

    // ---- items --------------------------------------------------------------------------------

    /** A creative stack's identity: its item and its tag (the game's SNBT writer sorts the keys). */
    private static String stackKey(ItemStack stack) {
        return GameFacts.itemId(stack.getItem()) + "\u0000" + (stack.getTag() == null ? "" : stack.getTag().toString());
    }

    private void items(Minecraft mc, Language english, boolean includeVariants, List<RawEntry> entries) {
        // The search tab's list, as Minecraft.createSearchTrees builds it.
        NonNullList<ItemStack> searchList = NonNullList.create();
        for (Item item : Registry.ITEM) {
            item.fillItemCategory(CreativeModeTab.TAB_SEARCH, searchList);
        }
        Set<String> inSearch = new HashSet<>();
        for (ItemStack stack : searchList) {
            inSearch.add(stackKey(stack));
        }
        // The category tabs, in the game's order.
        Map<String, List<String>> tabsByStack = new HashMap<>();
        List<ItemStack> tabOnly = new ArrayList<>();
        for (CreativeModeTab tab : CreativeModeTab.TABS) {
            if (tab == null || tab == CreativeModeTab.TAB_SEARCH || tab == CreativeModeTab.TAB_HOTBAR
                    || tab == CreativeModeTab.TAB_INVENTORY) {
                continue;
            }
            String tabName = ((CreativeModeTabAccessor) tab).mas$langId();
            NonNullList<ItemStack> shown = NonNullList.create();
            tab.fillItemList(shown);
            for (ItemStack stack : shown) {
                if (stack.isEmpty()) {
                    continue;
                }
                String key = stackKey(stack);
                List<String> tabs = tabsByStack.get(key);
                if (tabs == null) {
                    tabs = new ArrayList<>(1);
                    tabsByStack.put(key, tabs);
                    if (!inSearch.contains(key)) {
                        tabOnly.add(stack);
                    }
                }
                if (!tabs.contains(tabName)) {
                    tabs.add(tabName);
                }
            }
        }
        Set<Item> listed = Collections.newSetFromMap(new IdentityHashMap<>());
        Set<String> emitted = new HashSet<>();
        int rank = 0;
        List<ItemStack> creative = new ArrayList<>(searchList);
        creative.addAll(tabOnly);
        for (ItemStack stack : creative) {
            if (stack.isEmpty()) {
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
            entries.add(itemEntry(mc, english, stack, GameFacts.nbt(stack), true, tabs, order));
        }
        for (Item item : Registry.ITEM) {
            if (listed.contains(item)) {
                continue;
            }
            ItemStack stack = new ItemStack(item);
            entries.add(itemEntry(mc, english, stack, GameFacts.nbt(stack), false, Collections.<String>emptyList(),
                    null));
        }
    }

    private RawEntry itemEntry(Minecraft mc, Language english, ItemStack stack, String nbt, boolean creativeIn,
            List<String> tabs, Integer rank) {
        Item item = stack.getItem();
        String id = GameFacts.itemId(item);
        JsonObject data = new JsonObject();
        if (nbt != null) {
            data.addProperty("nbt", nbt);
        }
        Map<String, String> names = Collections.singletonMap(ENGLISH, name(stack.getHoverName(), english, id));
        boolean isBlock = item instanceof BlockItem;
        Block block = isBlock ? ((BlockItem) item).getBlock() : null;

        List<String> traits = new ArrayList<>();
        if (block != null && GameFacts.isPlant(block)) {
            traits.add("plant");
        }
        if (stack.isDamageableItem()) {
            traits.add("damageable");
        }
        // The game's own answer: the slot a mob or a player wears the stack in (head, chest, legs, feet).
        if (LivingEntity.getEquipmentSlotForItem(stack).getType() == EquipmentSlot.Type.ARMOR) {
            traits.add("wearable");
        }
        // What the operator tab of 1.19.3 gathers: the game master blocks (command blocks, structure
        // block, jigsaw), the command block minecart, the barrier, the structure void, the light block
        // and the debug stick.
        if (item instanceof GameMasterBlockItem || item == Items.COMMAND_BLOCK_MINECART || item == Items.BARRIER
                || item == Items.STRUCTURE_VOID || item == Items.LIGHT || item == Items.DEBUG_STICK) {
            traits.add("operator");
        }

        // The model the studio draws (ItemScene): the slot's model, no level, the studio's player.
        BakedModel model = mc.getItemRenderer().getModel(stack, null, mc.player, 0);
        boolean special = model.isCustomRenderer();
        boolean tinted = tinted(model, null);
        boolean animated = animated(model, null);
        boolean overrides = model.getOverrides() != ItemOverrides.EMPTY;
        boolean codeDriven = special || tinted || animated || overrides || block instanceof EntityBlock;

        Map<String, Object> hints = new LinkedHashMap<>();
        hints.put("special", special ? "builtin" : null);
        hints.put("tinted", tinted);
        hints.put("animated", animated);
        hints.put("overrides", overrides);
        hints.put("glint", stack.hasFoil());

        return new RawEntry("item", id, VariantProps.of(nbt == null ? null : stack.getTag()), null, isBlock, names,
                creativeIn, tabs, rank, stack.isEmpty() ? 0 : stack.getMaxStackSize(), traits, null, codeDriven, hints,
                data, null);
    }

    /** Whether a quad of {@code model} takes the game's colours (item or block colours by tint index). */
    private static boolean tinted(BakedModel model, BlockState state) {
        for (BakedQuad quad : GameCalls.quads(model, state)) {
            if (quad.isTinted()) {
                return true;
            }
        }
        return false;
    }

    /**
     * Whether a sprite of {@code model} has several frames (the studio draws its first one): the game
     * gives a sprite an animation ticker only then.
     */
    private static boolean animated(BakedModel model, BlockState state) {
        for (BakedQuad quad : GameCalls.quads(model, state)) {
            if (quad.getSprite().getAnimationTicker() != null) {
                return true;
            }
        }
        return false;
    }

    // ---- blocks -------------------------------------------------------------------------------

    private void blocks(Minecraft mc, Language english, boolean includeVariants, List<RawEntry> entries)
            throws RenderFailure {
        for (Block block : Registry.BLOCK) {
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
                    entries.add(blockEntry(mc, english, block, choice.key(), parts, data));
                }
            } else if (block.asItem() == Items.AIR) {
                List<BlockScene.Part> parts = Collections.singletonList(
                        new BlockScene.Part(block.defaultBlockState(), 0, 0, 0));
                JsonObject data = new JsonObject();
                data.addProperty("state", GameFacts.serialize(block.defaultBlockState()));
                entries.add(blockEntry(mc, english, block, null, parts, data));
            }
        }
    }

    private RawEntry blockEntry(Minecraft mc, Language english, Block block, String fixedVariant,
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
            tinted |= tinted(mc.getBlockRenderer().getBlockModel(state), state);
            blocks.add(GameFacts.blockId(state.getBlock()));
        }
        boolean codeDriven = special != null || tinted || block instanceof EntityBlock;
        Map<String, Object> hints = new LinkedHashMap<>();
        hints.put("blockstate", id);
        if (blocks.size() > 1) {
            blocks.remove(id);
            hints.put("otherBlocks", String.join(",", new TreeSet<>(blocks)));
        }
        hints.put("special", special);
        hints.put("tinted", tinted);
        List<String> traits = GameFacts.isPlant(block) ? Collections.singletonList("plant")
                : Collections.<String>emptyList();
        Map<String, String> names = Collections.singletonMap(ENGLISH, name(block.getName(), english, id));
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
        return Registry.BLOCK_ENTITY_TYPE.getKey(blockEntity.getType()).toString();
    }

    // ---- names --------------------------------------------------------------------------------

    private String name(Component component, Language english, String id) {
        String text = component.getString();
        String key = GameCalls.translationKey(component);
        if (key != null && !english.has(key)) {
            nameWarnings++;
            if (nameWarnings <= MAX_NAME_WARNINGS) {
                warn.accept("no en_us translation for " + key + " (" + id + "): the name is \"" + text + "\"");
            }
        }
        if (text.isEmpty()) {
            warn.accept("the game gives " + id + " an empty name: its identifier is used");
            return id;
        }
        return text;
    }
}
