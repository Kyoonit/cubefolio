package io.github.kyoonit.mas.adapter.fabric1212.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import com.mojang.serialization.JsonOps;
import io.github.kyoonit.mas.bridge.RenderFailure;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.blockentity.BannerRenderer;
import net.minecraft.client.renderer.blockentity.BeaconRenderer;
import net.minecraft.client.renderer.blockentity.BedRenderer;
import net.minecraft.client.renderer.blockentity.BellRenderer;
import net.minecraft.client.renderer.blockentity.BrushableBlockRenderer;
import net.minecraft.client.renderer.blockentity.CampfireRenderer;
import net.minecraft.client.renderer.blockentity.ChestRenderer;
import net.minecraft.client.renderer.blockentity.ConduitRenderer;
import net.minecraft.client.renderer.blockentity.DecoratedPotRenderer;
import net.minecraft.client.renderer.blockentity.EnchantTableRenderer;
import net.minecraft.client.renderer.blockentity.HangingSignRenderer;
import net.minecraft.client.renderer.blockentity.LecternRenderer;
import net.minecraft.client.renderer.blockentity.PistonHeadRenderer;
import net.minecraft.client.renderer.blockentity.ShulkerBoxRenderer;
import net.minecraft.client.renderer.blockentity.SignRenderer;
import net.minecraft.client.renderer.blockentity.SkullBlockRenderer;
import net.minecraft.client.renderer.blockentity.SpawnerRenderer;
import net.minecraft.client.renderer.blockentity.StructureBlockRenderer;
import net.minecraft.client.renderer.blockentity.TheEndGatewayRenderer;
import net.minecraft.client.renderer.blockentity.TheEndPortalRenderer;
import net.minecraft.client.renderer.blockentity.TrialSpawnerRenderer;
import net.minecraft.client.renderer.blockentity.VaultRenderer;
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

    static Holder<Item> item(String id) throws RenderFailure {
        ResourceLocation key = identifier(id);
        Optional<Holder.Reference<Item>> holder = BuiltInRegistries.ITEM.get(key);
        if (holder.isEmpty()) {
            throw new RenderFailure("unknown_target", "no item " + id + " in this version");
        }
        return holder.get();
    }

    static Block block(String id) throws RenderFailure {
        ResourceLocation key = identifier(id);
        Optional<Holder.Reference<Block>> holder = BuiltInRegistries.BLOCK.get(key);
        if (holder.isEmpty()) {
            throw new RenderFailure("unknown_target", "no block " + id + " in this version");
        }
        return holder.get().value();
    }

    private static ResourceLocation identifier(String id) throws RenderFailure {
        try {
            return ResourceLocation.parse(id);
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

    /**
     * Plants for classification (ASSET_FORMAT.md, A.3): vegetation, crops, vines, cacti, cane… not
     * leaves. {@code BushBlock} is the parent of flowers, saplings, crops and the like until 1.21.4
     * (renamed {@code VegetationBlock} in 1.21.5).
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

    // ---- names of game classes ----------------------------------------------------------------

    /**
     * The Mojang names of the block entity renderers (net.minecraft.client.renderer.blockentity, every
     * one 1.21.2 to 1.21.4 register), which draw the block views of beds, chests, end portals,
     * campfires and the like. These versions run with intermediary names ({@code class_827}), so
     * {@link Class#getSimpleName()} gives nothing readable: the class literals below are remapped with
     * the jar, the strings are not.
     */
    private static final Map<Class<?>, String> BLOCK_ENTITY_RENDERERS = blockEntityRenderers();

    private static Map<Class<?>, String> blockEntityRenderers() {
        Map<Class<?>, String> names = new HashMap<>();
        names.put(BannerRenderer.class, "BannerRenderer");
        names.put(BeaconRenderer.class, "BeaconRenderer");
        names.put(BedRenderer.class, "BedRenderer");
        names.put(BellRenderer.class, "BellRenderer");
        names.put(BrushableBlockRenderer.class, "BrushableBlockRenderer");
        names.put(CampfireRenderer.class, "CampfireRenderer");
        names.put(ChestRenderer.class, "ChestRenderer");
        names.put(ConduitRenderer.class, "ConduitRenderer");
        names.put(DecoratedPotRenderer.class, "DecoratedPotRenderer");
        names.put(EnchantTableRenderer.class, "EnchantTableRenderer");
        names.put(HangingSignRenderer.class, "HangingSignRenderer");
        names.put(LecternRenderer.class, "LecternRenderer");
        names.put(PistonHeadRenderer.class, "PistonHeadRenderer");
        names.put(ShulkerBoxRenderer.class, "ShulkerBoxRenderer");
        names.put(SignRenderer.class, "SignRenderer");
        names.put(SkullBlockRenderer.class, "SkullBlockRenderer");
        names.put(SpawnerRenderer.class, "SpawnerRenderer");
        names.put(StructureBlockRenderer.class, "StructureBlockRenderer");
        names.put(TheEndGatewayRenderer.class, "TheEndGatewayRenderer");
        names.put(TheEndPortalRenderer.class, "TheEndPortalRenderer");
        names.put(TrialSpawnerRenderer.class, "TrialSpawnerRenderer");
        names.put(VaultRenderer.class, "VaultRenderer");
        return names;
    }

    /**
     * The Mojang simple name of a game class, from {@code names}. A class missing from the table keeps
     * its runtime name, prefixed so that it is never taken for a readable one.
     */
    static String mojangSimpleName(Map<Class<?>, String> names, Class<?> type) {
        String name = names.get(type);
        if (name != null) {
            return name;
        }
        String runtime = type.getName();
        return "unmapped_" + runtime.substring(runtime.lastIndexOf('.') + 1);
    }

    /**
     * {@code name} without the first of {@code suffixes} it ends with, in snake case, for example
     * {@code ChestSpecialRenderer} → {@code chest}.
     */
    static String snakeName(String name, String... suffixes) {
        String result = name;
        for (String suffix : suffixes) {
            if (result.endsWith(suffix) && result.length() > suffix.length()) {
                result = result.substring(0, result.length() - suffix.length());
                break;
            }
        }
        return result.replaceAll("([a-z0-9])([A-Z])", "$1_$2").replace('$', '_').toLowerCase(Locale.ROOT);
    }

    /**
     * The game's block entity renderer drawn for {@code state} (BlockScene), for example
     * {@code ChestRenderer} → {@code chest}, or null.
     */
    static String special(BlockState state) {
        Object renderer = BlockScene.blockEntityRenderer(state);
        return renderer == null ? null
                : snakeName(mojangSimpleName(BLOCK_ENTITY_RENDERERS, renderer.getClass()), "SpecialRenderer", "Renderer");
    }

    /** True when the block has a colour provider: its model is tinted by code. */
    static boolean tinted(BlockState state) {
        return Minecraft.getInstance().getBlockColors().getColor(state, null, null, 0) != -1;
    }
}
