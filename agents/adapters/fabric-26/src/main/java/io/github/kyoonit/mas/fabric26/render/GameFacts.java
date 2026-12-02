package io.github.kyoonit.mas.fabric26.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import com.mojang.serialization.JsonOps;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.fabric26.mixin.BlockModelRenderStateAccessor;
import io.github.kyoonit.mas.fabric26.mixin.ItemLayerAccessor;
import io.github.kyoonit.mas.fabric26.mixin.ItemStackRenderStateAccessor;
import it.unimi.dsi.fastutil.ints.IntList;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.block.BlockModelRenderState;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.special.SpecialModelRenderer;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.Holder;
import net.minecraft.core.component.DataComponentPatch;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.resources.RegistryOps;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.BambooSaplingBlock;
import net.minecraft.world.level.block.BambooStalkBlock;
import net.minecraft.world.level.block.BigDripleafBlock;
import net.minecraft.world.level.block.BigDripleafStemBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.CactusBlock;
import net.minecraft.world.level.block.ChorusFlowerBlock;
import net.minecraft.world.level.block.ChorusPlantBlock;
import net.minecraft.world.level.block.CocoaBlock;
import net.minecraft.world.level.block.CropBlock;
import net.minecraft.world.level.block.GlowLichenBlock;
import net.minecraft.world.level.block.GrowingPlantBlock;
import net.minecraft.world.level.block.HangingRootsBlock;
import net.minecraft.world.level.block.NetherWartBlock;
import net.minecraft.world.level.block.PitcherCropBlock;
import net.minecraft.world.level.block.SporeBlossomBlock;
import net.minecraft.world.level.block.StemBlock;
import net.minecraft.world.level.block.SugarCaneBlock;
import net.minecraft.world.level.block.SweetBerryBushBlock;
import net.minecraft.world.level.block.VegetationBlock;
import net.minecraft.world.level.block.VineBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;

/** Small reads of the game shared by enumeration and drawing. Render thread only. */
final class GameFacts {
    /** Full-bright light, as the game's GUI renderers use. */
    static final int FULL_BRIGHT = 15728880;

    private GameFacts() {
    }

    static String itemId(Item item) {
        return BuiltInRegistries.ITEM.getKey(item).toString();
    }

    static String blockId(Block block) {
        return BuiltInRegistries.BLOCK.getKey(block).toString();
    }

    static Holder<Item> item(String id) throws RenderFailure {
        Identifier key = identifier(id);
        Optional<Holder.Reference<Item>> holder = BuiltInRegistries.ITEM.get(key);
        if (holder.isEmpty()) {
            throw new RenderFailure("unknown_target", "no item " + id + " in this version");
        }
        return holder.get();
    }

    static Block block(String id) throws RenderFailure {
        Identifier key = identifier(id);
        Optional<Holder.Reference<Block>> holder = BuiltInRegistries.BLOCK.get(key);
        if (holder.isEmpty()) {
            throw new RenderFailure("unknown_target", "no block " + id + " in this version");
        }
        return holder.get().value();
    }

    private static Identifier identifier(String id) throws RenderFailure {
        try {
            return Identifier.parse(id);
        } catch (RuntimeException failure) {
            throw new RenderFailure("unknown_target", "\"" + id + "\" is not a game identifier");
        }
    }

    /** Registry-aware JSON operations of the studio world (enchantments, potions, instruments…). */
    static RegistryOps<JsonElement> jsonOps() throws RenderFailure {
        Minecraft mc = Minecraft.getInstance();
        if (mc.level == null) {
            throw new RenderFailure("game_error", "the studio world is not loaded");
        }
        return mc.level.registryAccess().createSerializationContext(JsonOps.INSTANCE);
    }

    /** The components of {@code stack} that differ from its item's defaults, as the game's codec writes them. */
    static JsonElement encodePatch(ItemStack stack, RegistryOps<JsonElement> ops) {
        return DataComponentPatch.CODEC.encodeStart(ops, stack.getComponentsPatch())
                .getOrThrow(message -> new IllegalStateException("cannot encode the components of "
                        + itemId(stack.getItem()) + ": " + message));
    }

    /** The stack of one item with these components ({@code null}: none), exactly as enumerated. */
    static ItemStack stack(String id, String components) throws RenderFailure {
        Holder<Item> item = item(id);
        if (components == null || components.isEmpty()) {
            return new ItemStack(item, 1, DataComponentPatch.EMPTY);
        }
        DataComponentPatch patch;
        try {
            JsonElement json = JsonParser.parseString(components);
            patch = DataComponentPatch.CODEC.parse(jsonOps(), json).getOrThrow(IllegalArgumentException::new);
        } catch (RuntimeException failure) {
            throw new RenderFailure("unknown_target", "the components of " + id + " are not valid in this version: "
                    + failure.getMessage());
        }
        return new ItemStack(item, 1, patch);
    }

    static String serialize(BlockState state) {
        return BlockStateParser.serialize(state);
    }

    /** A block state written as {@link #serialize} writes it, for example {@code minecraft:water[level=0]}. */
    static BlockState parseState(String text) throws RenderFailure {
        try {
            return BlockStateParser.parseForBlock(BuiltInRegistries.BLOCK, text, false).blockState();
        } catch (CommandSyntaxException failure) {
            throw new RenderFailure("unknown_target", "block state \"" + text + "\" is not valid in this version: "
                    + failure.getMessage());
        }
    }

    /**
     * {@code state} with each property of {@code values} set. A property the block lacks is an error
     * when {@code strict}, skipped otherwise.
     */
    static BlockState withProperties(BlockState state, Map<String, String> values, boolean strict) {
        BlockState result = state;
        for (Map.Entry<String, String> entry : values.entrySet()) {
            Property<?> property = result.getBlock().getStateDefinition().getProperty(entry.getKey());
            if (property == null) {
                if (strict) {
                    throw new IllegalArgumentException(blockId(result.getBlock()) + " has no property "
                            + entry.getKey());
                }
                continue;
            }
            result = with(result, property, entry.getValue());
        }
        return result;
    }

    static boolean hasProperty(Block block, String name) {
        return block.getStateDefinition().getProperty(name) != null;
    }

    private static <T extends Comparable<T>> BlockState with(BlockState state, Property<T> property, String value) {
        Optional<T> parsed = property.getValue(value);
        if (parsed.isEmpty()) {
            throw new IllegalArgumentException(blockId(state.getBlock()) + ": \"" + value
                    + "\" is not a value of " + property.getName());
        }
        return state.setValue(property, parsed.get());
    }

    /** Plants for classification (ASSET_FORMAT.md, A.3): vegetation, crops, vines, cacti, cane… not leaves. */
    static boolean isPlant(Block block) {
        return block instanceof VegetationBlock || block instanceof CactusBlock || block instanceof SugarCaneBlock
                || block instanceof VineBlock || block instanceof BambooStalkBlock || block instanceof BambooSaplingBlock
                || block instanceof ChorusPlantBlock || block instanceof ChorusFlowerBlock || block instanceof CocoaBlock
                || block instanceof GrowingPlantBlock || block instanceof SporeBlossomBlock
                || block instanceof HangingRootsBlock || block instanceof BigDripleafBlock
                || block instanceof BigDripleafStemBlock || block instanceof GlowLichenBlock;
    }

    /** Crops with growth stages (catalog predicate {@code crop}). */
    static boolean isCrop(Block block) {
        return block instanceof CropBlock || block instanceof StemBlock || block instanceof NetherWartBlock
                || block instanceof CocoaBlock || block instanceof SweetBerryBushBlock || block instanceof PitcherCropBlock;
    }

    // ---- resolved models ---------------------------------------------------------------------

    /** Name of a special renderer, for example {@code ChestSpecialRenderer} → {@code chest}. */
    static String specialName(Object renderer) {
        Class<?> type = renderer.getClass();
        String name = type.getSimpleName();
        if (name.isEmpty()) {
            name = type.getName().substring(type.getName().lastIndexOf('.') + 1);
        }
        for (String suffix : new String[] {"SpecialRenderer", "Renderer"}) {
            if (name.endsWith(suffix) && name.length() > suffix.length()) {
                name = name.substring(0, name.length() - suffix.length());
                break;
            }
        }
        return name.replaceAll("([a-z0-9])([A-Z])", "$1_$2").replace('$', '_').toLowerCase(Locale.ROOT);
    }

    /** What a resolved item shows: special renderer (first one), tints, glint. */
    record ItemLooks(String special, boolean tinted, boolean foil) {
    }

    static ItemLooks looks(ItemStackRenderState state) {
        ItemStackRenderStateAccessor access = (ItemStackRenderStateAccessor) state;
        ItemStackRenderState.LayerRenderState[] layers = access.mas$layers();
        String special = null;
        boolean tinted = false;
        boolean foil = false;
        for (int i = 0; i < access.mas$activeLayerCount(); i++) {
            ItemLayerAccessor layer = (ItemLayerAccessor) layers[i];
            SpecialModelRenderer<Object> renderer = layer.mas$specialRenderer();
            if (renderer != null && special == null) {
                special = specialName(renderer);
            }
            IntList tints = layer.mas$tintLayers();
            tinted |= tints != null && !tints.isEmpty();
            foil |= layer.mas$foilType() != ItemStackRenderState.FoilType.NONE;
        }
        return new ItemLooks(special, tinted, foil);
    }

    /** Turns the enchantment glint off on every layer ({@code glint: off}). */
    static void removeGlint(ItemStackRenderState state) {
        ItemStackRenderStateAccessor access = (ItemStackRenderStateAccessor) state;
        ItemStackRenderState.LayerRenderState[] layers = access.mas$layers();
        for (int i = 0; i < access.mas$activeLayerCount(); i++) {
            layers[i].setFoilType(ItemStackRenderState.FoilType.NONE);
        }
    }

    static String special(BlockModelRenderState state) {
        SpecialModelRenderer<?> renderer = ((BlockModelRenderStateAccessor) state).mas$specialRenderer();
        return renderer == null ? null : specialName(renderer);
    }

    static boolean tinted(BlockModelRenderState state) {
        IntList tints = ((BlockModelRenderStateAccessor) state).mas$tintLayers();
        return tints != null && !tints.isEmpty();
    }
}
