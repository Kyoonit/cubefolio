package io.github.kyoonit.mas.adapter.fabric1205.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import com.mojang.serialization.JsonOps;
import io.github.kyoonit.mas.bridge.RenderFailure;
import java.util.Map;
import java.util.Optional;
import net.minecraft.client.Minecraft;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.Holder;
import net.minecraft.core.component.DataComponentPatch;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.RegistryOps;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.BambooSaplingBlock;
import net.minecraft.world.level.block.BambooStalkBlock;
import net.minecraft.world.level.block.BigDripleafBlock;
import net.minecraft.world.level.block.BigDripleafStemBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.BushBlock;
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

    static Item item(String id) throws RenderFailure {
        Optional<Item> item = BuiltInRegistries.ITEM.getOptional(location(id));
        if (item.isEmpty()) {
            throw new RenderFailure("unknown_target", "no item " + id + " in this version");
        }
        return item.get();
    }

    static Block block(String id) throws RenderFailure {
        Optional<Block> block = BuiltInRegistries.BLOCK.getOptional(location(id));
        if (block.isEmpty()) {
            throw new RenderFailure("unknown_target", "no block " + id + " in this version");
        }
        return block.get();
    }

    static ResourceLocation location(String id) throws RenderFailure {
        ResourceLocation location = ResourceLocation.tryParse(id);
        if (location == null) {
            throw new RenderFailure("unknown_target", "\"" + id + "\" is not a game identifier");
        }
        return location;
    }

    /**
     * Registry-aware JSON operations of the studio world (enchantments, potions, instruments, painting
     * variants…: since 1.20.5 a stack's data are item components, some of which name registry entries).
     */
    static RegistryOps<JsonElement> jsonOps() throws RenderFailure {
        Minecraft mc = Minecraft.getInstance();
        if (mc.level == null) {
            throw new RenderFailure("game_error", "the studio world is not loaded");
        }
        return mc.level.registryAccess().createSerializationContext(JsonOps.INSTANCE);
    }

    /**
     * The components of {@code stack} that differ from its item's defaults, as the game's codec writes
     * them (the same form as the 1.21.5-1.21.11 and 26.x agents: {@code data.components}).
     */
    static JsonElement encodePatch(ItemStack stack, RegistryOps<JsonElement> ops) {
        return DataComponentPatch.CODEC.encodeStart(ops, stack.getComponentsPatch())
                .getOrThrow(message -> new IllegalStateException("cannot encode the components of "
                        + itemId(stack.getItem()) + ": " + message));
    }

    /** The stack of one item with these components ({@code null}: none), exactly as enumerated. */
    static ItemStack stack(String id, String components) throws RenderFailure {
        Holder<Item> item = BuiltInRegistries.ITEM.wrapAsHolder(item(id));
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
            return BlockStateParser.parseForBlock(BuiltInRegistries.BLOCK.asLookup(), text, false).blockState();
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

    /**
     * Plants for classification (ASSET_FORMAT.md, A.3): vegetation ({@code BushBlock} in 1.21.1, the
     * class 26.x calls {@code VegetationBlock}), crops, vines, cacti, cane… not leaves.
     */
    static boolean isPlant(Block block) {
        return block instanceof BushBlock || block instanceof CactusBlock || block instanceof SugarCaneBlock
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
}
