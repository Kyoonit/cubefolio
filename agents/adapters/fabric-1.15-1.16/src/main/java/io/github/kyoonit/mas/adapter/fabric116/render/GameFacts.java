package io.github.kyoonit.mas.adapter.fabric116.render;

import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import io.github.kyoonit.mas.bridge.RenderFailure;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.TreeSet;
import java.util.regex.Pattern;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.Registry;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.StringTag;
import net.minecraft.nbt.Tag;
import net.minecraft.nbt.TagParser;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.block.BambooBlock;
import net.minecraft.world.level.block.BambooSaplingBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.BushBlock;
import net.minecraft.world.level.block.CactusBlock;
import net.minecraft.world.level.block.ChorusFlowerBlock;
import net.minecraft.world.level.block.ChorusPlantBlock;
import net.minecraft.world.level.block.CocoaBlock;
import net.minecraft.world.level.block.CropBlock;
import net.minecraft.world.level.block.GrowingPlantBlock;
import net.minecraft.world.level.block.NetherWartBlock;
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
    /** A compound key written without quotes ({@code CompoundTag.SIMPLE_VALUE} of 1.16.5). */
    private static final Pattern SIMPLE_KEY = Pattern.compile("[A-Za-z0-9._+-]+");

    private GameFacts() {
    }

    static String itemId(Item item) {
        return Registry.ITEM.getKey(item).toString();
    }

    static String blockId(Block block) {
        return Registry.BLOCK.getKey(block).toString();
    }

    static Item item(String id) throws RenderFailure {
        Optional<Item> item = Registry.ITEM.getOptional(location(id));
        if (!item.isPresent()) {
            throw new RenderFailure("unknown_target", "no item " + id + " in this version");
        }
        return item.get();
    }

    static Block block(String id) throws RenderFailure {
        Optional<Block> block = Registry.BLOCK.getOptional(location(id));
        if (!block.isPresent()) {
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
     * The tag of {@code stack} when it differs from the tag of a new stack of its item (damageable
     * items start with {@code {Damage:0}}): null when the stack is its item's default. Written as
     * {@link #snbt} writes it, keys sorted, so the text is stable.
     */
    static String nbt(ItemStack stack) {
        CompoundTag tag = stack.getTag();
        CompoundTag initial = new ItemStack(stack.getItem()).getTag();
        if (tag == null || tag.isEmpty() || Objects.equals(tag, initial)) {
            return null;
        }
        return snbt(tag);
    }

    /**
     * {@code tag} in the game's SNBT syntax, as {@code CompoundTag.toString} writes it but with the
     * keys of every compound sorted: 1.16.5 sorts them only when its debug log is on, and otherwise
     * follows the order of a hash map, which depends on how the tag was built. {@link TagParser}
     * reads it back to the same tag.
     */
    static String snbt(Tag tag) {
        if (tag instanceof CompoundTag) {
            CompoundTag compound = (CompoundTag) tag;
            StringBuilder text = new StringBuilder("{");
            for (String key : new TreeSet<>(compound.getAllKeys())) {
                if (text.length() != 1) {
                    text.append(',');
                }
                text.append(SIMPLE_KEY.matcher(key).matches() ? key : StringTag.quoteAndEscape(key)).append(':')
                        .append(snbt(compound.get(key)));
            }
            return text.append('}').toString();
        }
        if (tag instanceof ListTag) {
            StringBuilder text = new StringBuilder("[");
            for (Tag element : (ListTag) tag) {
                if (text.length() != 1) {
                    text.append(',');
                }
                text.append(snbt(element));
            }
            return text.append(']').toString();
        }
        return String.valueOf(tag);
    }

    /** The stack of one item with this tag ({@code null}: the item's default stack), exactly as enumerated. */
    static ItemStack stack(String id, String nbt) throws RenderFailure {
        Item item = item(id);
        ItemStack stack = new ItemStack(item);
        if (nbt == null || nbt.isEmpty()) {
            return stack;
        }
        try {
            stack.setTag(TagParser.parseTag(nbt));
        } catch (CommandSyntaxException failure) {
            throw new RenderFailure("unknown_target", "the tag of " + id + " is not valid SNBT in this version: "
                    + failure.getMessage());
        }
        return stack;
    }

    static String serialize(BlockState state) {
        return BlockStateParser.serialize(state);
    }

    /** A block state written as {@link #serialize} writes it, for example {@code minecraft:water[level=0]}. */
    static BlockState parseState(String text) throws RenderFailure {
        try {
            BlockStateParser parser = new BlockStateParser(new StringReader(text), false).parse(false);
            if (parser.getState() == null) {
                throw new RenderFailure("unknown_target", "block state \"" + text + "\" names no block state");
            }
            return parser.getState();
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
        if (!parsed.isPresent()) {
            throw new IllegalArgumentException(blockId(state.getBlock()) + ": \"" + value
                    + "\" is not a value of " + property.getName());
        }
        return state.setValue(property, parsed.get());
    }

    /**
     * Plants for classification (ASSET_FORMAT.md, A.3): vegetation ({@code BushBlock}: flowers,
     * saplings, grass, fungi, roots, seagrass…), crops, vines, cacti, cane, bamboo, chorus, cocoa, the
     * growing plants of 1.16 (kelp, weeping and twisting vines)… not leaves.
     */
    static boolean isPlant(Block block) {
        return block instanceof BushBlock || block instanceof CactusBlock || block instanceof SugarCaneBlock
                || block instanceof VineBlock || block instanceof BambooBlock || block instanceof BambooSaplingBlock
                || block instanceof ChorusPlantBlock || block instanceof ChorusFlowerBlock || block instanceof CocoaBlock
                || block instanceof GrowingPlantBlock;
    }

    /** Crops with growth stages (catalog predicate {@code crop}). */
    static boolean isCrop(Block block) {
        return block instanceof CropBlock || block instanceof StemBlock || block instanceof NetherWartBlock
                || block instanceof CocoaBlock || block instanceof SweetBerryBushBlock;
    }
}
