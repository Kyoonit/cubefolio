package io.github.kyoonit.mas.adapter.legacy18;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.github.kyoonit.mas.adapter.legacy18.mixin.BlockEntityRenderDispatcherAccessor;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.catalog.AssemblyCatalog;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import net.minecraft.block.BannerBlock;
import net.minecraft.block.Block;
import net.minecraft.block.Blocks;
import net.minecraft.block.ChestBlock;
import net.minecraft.block.DoublePlantBlock;
import net.minecraft.block.LiquidBlock;
import net.minecraft.block.MovingBlock;
import net.minecraft.block.RedstoneWireBlock;
import net.minecraft.block.SignBlock;
import net.minecraft.block.SkullBlock;
import net.minecraft.block.entity.BannerBlockEntity;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.entity.ChestBlockEntity;
import net.minecraft.block.entity.SignBlockEntity;
import net.minecraft.block.entity.SkullBlockEntity;
import net.minecraft.block.state.BlockState;
import net.minecraft.block.state.property.Property;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.entity.BlockEntityRenderDispatcher;
import net.minecraft.client.render.model.block.BakedModel;
import net.minecraft.client.render.platform.GlStateManager;
import net.minecraft.client.render.platform.Lighting;
import net.minecraft.client.render.texture.AbstractTexture;
import net.minecraft.client.render.texture.Texture;
import net.minecraft.client.render.texture.TextureAtlas;
import net.minecraft.client.world.color.FoliageColors;
import net.minecraft.client.world.color.GrassColors;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.Items;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.SnbtParser;
import net.minecraft.resource.Identifier;
import net.minecraft.util.math.BlockPos;
import net.minecraft.util.math.Direction;
import net.minecraft.world.WorldView;
import net.minecraft.world.biome.Biome;
import net.minecraft.world.gen.WorldGeneratorType;
import org.lwjgl.opengl.GL11;

/**
 * {@link RenderBackend} of Minecraft 1.8: every image comes from the game's own drawing code, on
 * the render thread, into an off-screen target ({@link OffscreenCanvas}).
 * <ul>
 * <li>{@code inventory}: {@code ItemRenderer.renderGuiItem}, the path of the inventory slots, with
 * the GUI item lighting; chests, banners and heads go through the game's block entity item
 * renderer, as in the inventory.</li>
 * <li>{@code blockstate}: the GUI block transform (30° down, 225° around the vertical) and the GUI
 * lighting; a model block is drawn by {@code BlockModelRenderer.render(model, brightness, r, g, b)},
 * the game's out-of-world block path; a chest, a sign, a standing banner and a head by their block
 * entity renderer; air draws nothing (the engine then reports {@code empty_render}).</li>
 * <li>{@code entity}: the game's entity renderer along the inventory screen's path, see
 * {@link EntityStudio18}.</li>
 * </ul>
 * There is no substitute drawing (I-1): what 1.8 can draw only inside a world (liquids, the wall
 * banner, the end portal, the moving piston) is refused with {@code unsupported}.
 */
final class LegacyRenderBackend implements RenderBackend {
    /** Brightness of the game's out-of-world block path (falling blocks, minecart contents). */
    private static final float BRIGHTNESS = 1.0F;
    /** Fraction of the canvas the scene takes in the trial render; the engine then frames it. */
    private static final float TRIAL_FILL = 0.75F;
    private static final double COS_30 = Math.cos(Math.toRadians(30.0));
    private static final double SIN_30 = 0.5;
    private static final double COS_45 = Math.sqrt(0.5);

    private final LegacyEnumerator enumerator;
    private final OffscreenCanvas canvas;
    /** The session log: a block drawn white because its colour could not be read says so there. */
    private final LegacyEnumerator.Log log;

    LegacyRenderBackend(LegacyEnumerator.Log log) {
        Assemblies18 assemblies = new Assemblies18(AssemblyCatalog.load().assemblies());
        if (!assemblies.unknownPredicates().isEmpty()) {
            log.log("warn", "assemblies without a 1.8 predicate match no block: " + assemblies.unknownPredicates());
        }
        enumerator = new LegacyEnumerator(assemblies, log);
        this.log = log;
        canvas = new OffscreenCanvas();
    }

    @Override
    public int maxCanvas() {
        return canvas.maxCanvas();
    }

    @Override
    public List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants) throws RenderFailure {
        return enumerate(kinds, includeVariants, EntityVariantOptions.DEFAULTS);
    }

    @Override
    public List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants)
            throws RenderFailure {
        try {
            return enumerator.enumerate(kinds, includeVariants, entityVariants);
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "the game could not be enumerated: " + failure, failure);
        }
    }

    @Override
    public Prepared prepare(RenderTarget target) throws RenderFailure {
        try {
            if ("inventory".equals(target.render)) {
                return prepareStack(target);
            } else if ("blockstate".equals(target.render)) {
                return prepareBlocks(target, log);
            } else if ("entity".equals(target.render)) {
                return EntityStudio18.prepare(target);
            }
            throw new RenderFailure("unsupported", "unknown render type " + target.render);
        } catch (RenderFailure failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "the game could not resolve " + target.id + ": " + failure, failure);
        }
    }

    @Override
    public RenderPass draw(Prepared target, Placement placement, int size, Background background)
            throws RenderFailure {
        if (!(target instanceof Scene)) {
            throw new RenderFailure("game_error", "the target was not prepared by this adapter");
        }
        Scene scene = (Scene) target;
        prepareDispatchers();
        Hooks.beginDraw(scene.glint);
        try {
            return canvas.draw(scene.bind(placement), size, background, scene.depth(placement, size));
        } finally {
            Hooks.endDraw();
        }
    }

    @Override
    public void release(Prepared target) {
        // An entity is removed (it was never added to the world); other prepared targets hold only
        // game objects made for them, which the collector frees.
        if (target instanceof EntityStudio18.EntityScene) {
            try {
                ((EntityStudio18.EntityScene) target).release();
            } catch (RuntimeException ignored) {
                // release never throws (RenderBackend); the reference is dropped either way.
            }
        }
    }

    /** Frees the off-screen targets (end of the session). */
    void close() {
        canvas.close();
    }

    // ---- inventory -----------------------------------------------------------------------------

    private static Prepared prepareStack(RenderTarget target) throws RenderFailure {
        Identifier key = new Identifier(target.id);
        if (!Item.REGISTRY.containsKey(key)) {
            throw new RenderFailure("unknown_target", "no item " + target.id + " in this version");
        }
        Item item = (Item) Item.REGISTRY.get(key);
        int meta = integer(target.data, "meta", 0, Short.MAX_VALUE, target.id);
        ItemStack stack = new ItemStack(item, 1, meta);
        JsonElement nbt = target.data.get("nbt");
        if (nbt != null && !nbt.isJsonNull()) {
            String text = nbt.isJsonPrimitive() && nbt.getAsJsonPrimitive().isString() ? nbt.getAsString() : null;
            if (text == null) {
                throw new RenderFailure("unknown_target", target.id + ": data.nbt is not a string");
            }
            NbtCompound compound;
            try {
                compound = SnbtParser.parse(text);
            } catch (Exception e) {
                throw new RenderFailure("unknown_target", target.id + ": data.nbt is not valid NBT: " + e.getMessage());
            }
            stack.setNbt(compound);
        }
        return new StackScene(stack, target.glint);
    }

    // ---- block views ---------------------------------------------------------------------------

    private static Prepared prepareBlocks(RenderTarget target, LegacyEnumerator.Log log) throws RenderFailure {
        List<Part> parts = parts(target);
        Minecraft mc = Minecraft.getInstance();
        List<Part> drawn = new ArrayList<Part>();
        ChestBlockEntity chestPair = null;
        for (int i = 0; i < parts.size(); i++) {
            Part part = parts.get(i);
            Block block = part.state.getBlock();
            int type = block.getRenderType();
            String id = BlockStates18.id(block);
            if (block instanceof LiquidBlock || type == 1) {
                throw new RenderFailure("unsupported", id + " is drawn only by the world's fluid renderer in 1.8");
            } else if (block instanceof ChestBlock) {
                ChestBlockEntity chest = new ChestBlockEntity(((ChestBlock) block).type);
                if (chestPair != null) {
                    // Second half: the first half draws the large chest across both blocks.
                    if (part.dx != 1 || part.dy != 0 || part.dz != 0
                            || !"north".equals(facing(part.state))) {
                        throw new RenderFailure("unsupported", "the 1.8 agent draws a double chest facing north only");
                    }
                    chestPair.eastNeighbor = chest;
                    chestPair = null;
                    continue;
                }
                if (i + 1 < parts.size() && parts.get(i + 1).state.getBlock() == block) {
                    if (part.dx != 0 || part.dy != 0 || part.dz != 0 || !"north".equals(facing(part.state))) {
                        throw new RenderFailure("unsupported", "the 1.8 agent draws a double chest facing north only");
                    }
                    chestPair = chest;
                }
                drawn.add(part.withBlockEntity(chest, chestTurn(part.state, chestPair != null)));
            } else if (block instanceof SignBlock || block instanceof SkullBlock) {
                drawn.add(part.withBlockEntity(fixedBlockEntity(part.state), null));
            } else if (block instanceof BannerBlock) {
                if (block != Blocks.STANDING_BANNER && mc.world == null) {
                    throw new RenderFailure("unsupported", id + ": 1.8 draws a wall banner only with a world");
                }
                drawn.add(part.withBlockEntity(fixedBlockEntity(part.state), null));
            } else if (block instanceof MovingBlock) {
                // The moving piston draws the block it moves, held by a block entity that only a
                // moving piston creates; placed alone it has none and the game draws nothing either.
                continue;
            } else if (type == 3) {
                BakedModel model = mc.getBlockRenderDispatcher().getModelShaper().getModel(part.state);
                if (model == null) {
                    throw new RenderFailure("game_error", "the game has no model for " + BlockStates18.serialize(part.state));
                }
                drawn.add(part.withModel(model, tint(part.state, parts, log)));
            } else if (type == -1 && block.hasBlockEntity()) {
                throw new RenderFailure("unsupported", id + " is drawn only by its block entity renderer inside a world");
            } else if (type == -1) {
                // Air and other invisible blocks: nothing to draw, the engine reports empty_render.
                continue;
            } else {
                throw new RenderFailure("unsupported", id + " has render type " + type + ", which 1.8 draws only in a world");
            }
        }
        return new BlockScene(drawn, bounds(parts), target.glint);
    }

    private static List<Part> parts(RenderTarget target) throws RenderFailure {
        List<Part> parts = new ArrayList<Part>();
        JsonElement list = target.data.get("parts");
        try {
            if (list != null && !list.isJsonNull()) {
                if (!list.isJsonArray() || list.getAsJsonArray().size() == 0) {
                    throw new RenderFailure("unknown_target", target.id + ": data.parts is not a non-empty array");
                }
                for (JsonElement element : list.getAsJsonArray()) {
                    if (!element.isJsonObject()) {
                        throw new RenderFailure("unknown_target", target.id + ": a part is not an object");
                    }
                    JsonObject part = element.getAsJsonObject();
                    JsonElement offset = part.get("offset");
                    if (offset == null || !offset.isJsonArray() || offset.getAsJsonArray().size() != 3) {
                        throw new RenderFailure("unknown_target", target.id + ": a part has no [x, y, z] offset");
                    }
                    JsonArray xyz = offset.getAsJsonArray();
                    parts.add(new Part(BlockStates18.parse(string(part, "state", target.id)), xyz.get(0).getAsInt(),
                            xyz.get(1).getAsInt(), xyz.get(2).getAsInt()));
                }
            } else {
                parts.add(new Part(BlockStates18.parse(string(target.data, "state", target.id)), 0, 0, 0));
            }
        } catch (IllegalArgumentException e) {
            // Unknown block, property or value; also a malformed number in an offset.
            throw new RenderFailure("unknown_target", target.id + ": " + e.getMessage());
        } catch (IllegalStateException e) {
            throw new RenderFailure("unknown_target", target.id + ": " + e.getMessage());
        }
        return parts;
    }

    /**
     * Colour of the tinted quads of a block view, as the game colours the block out of a world: the
     * inventory colour of the block ({@code Block.getColor(state)}, foliage and grass at their
     * default colour); for the double plant, the colour of its item, the one block that holds its
     * grass colour only there; for redstone wire, the colour of its power level.
     */
    private static int tint(BlockState state, List<Part> parts, LegacyEnumerator.Log log) {
        Block block = state.getBlock();
        if (block instanceof DoublePlantBlock) {
            Item item = Item.byBlock(block);
            if (item == null) {
                return 0xFFFFFF;
            }
            // The variant of the plant is the lower half's: the first part of the assembly.
            BlockState lower = parts.get(0).state;
            int meta = lower.getBlock() == block ? block.getMetadataFromState(lower) & 7 : 0;
            return item.getColorTint(new ItemStack(item, 1, meta), 0);
        }
        if (block instanceof RedstoneWireBlock) {
            return block.getColorTint(new SingleStateView(state), BlockPos.ORIGIN, 0);
        }
        int inventory = block.getColor(state);
        if (inventory != 0xFFFFFF) {
            return inventory;
        }
        // A block with no inventory colour that a world colours by its biome (sugar cane takes the
        // grass colour of its biome, SugarCaneBlock.getColorTint, its model has a tint index): out of
        // a world it takes the default colour the inventory gives grass and tall grass
        // (GrassColors at 0.5, 1.0) or leaves (FoliageColors default), not white.
        try {
            int world = block.getColorTint(new SingleStateView(state), BlockPos.ORIGIN, 0);
            if (world == Biome.PLAINS.getGrassColor(BlockPos.ORIGIN)) {
                return GrassColors.getColor(0.5D, 1.0D);
            }
            if (world == Biome.PLAINS.getFoliageColor(BlockPos.ORIGIN)) {
                return FoliageColors.getDefaultColor();
            }
        } catch (RuntimeException failure) {
            // A block whose world colour needs more than one block state keeps its inventory colour,
            // white here, and says so.
            log.log("debug", BlockStates18.serialize(state) + ": no world colour out of a world (" + failure
                    + "), its tinted faces are drawn white");
        }
        return inventory;
    }

    /**
     * Sign, head, banner: a block entity whose block and metadata are the target's. The captured
     * locals must not be named {@code block}: inside the anonymous subclasses that name is the
     * inherited cache field {@code BlockEntity.block} (null here), which would make the renderers
     * draw a standing sign or banner as a wall one.
     */
    private static BlockEntity fixedBlockEntity(final BlockState state) {
        final Block targetBlock = state.getBlock();
        final int targetMeta = targetBlock.getMetadataFromState(state);
        if (targetBlock instanceof SignBlock) {
            return new SignBlockEntity() {
                @Override
                public Block getBlock() {
                    return targetBlock;
                }

                @Override
                public int getBlockMetadata() {
                    return targetMeta;
                }
            };
        } else if (targetBlock instanceof SkullBlock) {
            return new SkullBlockEntity() {
                @Override
                public Block getBlock() {
                    return targetBlock;
                }

                @Override
                public int getBlockMetadata() {
                    return targetMeta;
                }
            };
        }
        BannerBlockEntity banner = new BannerBlockEntity() {
            @Override
            public Block getBlock() {
                return targetBlock;
            }

            @Override
            public int getBlockMetadata() {
                return targetMeta;
            }
        };
        // A banner block entity draws nothing until its patterns are loaded, which the game does from
        // the server's data or from an item. The block has no colour of its own in 1.8: load it as
        // the banner item of the block entity's default base colour (0, black) would.
        banner.set(new ItemStack(Items.BANNER, 1, 0));
        // Without a world the renderer draws every banner standing; with one it reads the block (wall
        // or standing) and waves the cloth with the world time, held at 0 in a studio render
        // (BannerRendererMixin).
        banner.setWorld(Minecraft.getInstance().world);
        return banner;
    }

    /**
     * Turn of a chest drawn without a world: the chest renderer then uses metadata 0 (front to the
     * south, +z), so the scene turns it to its facing as the renderer turns a placed chest, around
     * the centre of the single or the large chest.
     */
    private static float[] chestTurn(BlockState state, boolean large) throws RenderFailure {
        String facing = facing(state);
        float angle;
        if ("south".equals(facing) || facing == null) {
            angle = 0.0F;
        } else if ("north".equals(facing)) {
            angle = 180.0F;
        } else if ("west".equals(facing)) {
            angle = 90.0F;
        } else if ("east".equals(facing)) {
            angle = -90.0F;
        } else {
            throw new RenderFailure("unsupported", "a chest facing " + facing + " cannot be drawn");
        }
        return new float[] {angle, large ? 1.0F : 0.5F, 0.5F};
    }

    private static String facing(BlockState state) {
        Property property = BlockStates18.property(state, "facing");
        return property == null ? null : BlockStates18.valueName(property, state.get(property));
    }

    /** Cells taken by the parts: {minX, minY, minZ, maxX, maxY, maxZ}, in blocks. */
    private static float[] bounds(List<Part> parts) {
        float[] box = {Float.MAX_VALUE, Float.MAX_VALUE, Float.MAX_VALUE, -Float.MAX_VALUE, -Float.MAX_VALUE,
                -Float.MAX_VALUE};
        for (Part part : parts) {
            box[0] = Math.min(box[0], part.dx);
            box[1] = Math.min(box[1], part.dy);
            box[2] = Math.min(box[2], part.dz);
            box[3] = Math.max(box[3], part.dx + 1);
            box[4] = Math.max(box[4], part.dy + 1);
            box[5] = Math.max(box[5], part.dz + 1);
        }
        return box;
    }

    /**
     * The block entity renderers draw with the texture manager and the text renderer that the game
     * gives them only while a world is drawn. A studio render may happen before the studio world
     * exists: give them the game's own, once.
     */
    private static void prepareDispatchers() {
        Minecraft mc = Minecraft.getInstance();
        BlockEntityRenderDispatcher dispatcher = BlockEntityRenderDispatcher.INSTANCE;
        if (dispatcher.textureManager == null) {
            dispatcher.textureManager = mc.getTextureManager();
        }
        BlockEntityRenderDispatcherAccessor accessor = (BlockEntityRenderDispatcherAccessor) dispatcher;
        if (accessor.mas$textRenderer() == null) {
            accessor.mas$setTextRenderer(mc.textRenderer);
        }
    }

    // ---- data helpers --------------------------------------------------------------------------

    private static int integer(JsonObject data, String name, int min, int max, String id) throws RenderFailure {
        JsonElement value = data.get(name);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
            throw new RenderFailure("unknown_target", id + ": data." + name + " is missing or not a number");
        }
        double number = value.getAsDouble();
        if (number != Math.rint(number) || number < min || number > max) {
            throw new RenderFailure("unknown_target", id + ": data." + name + " = " + value + " is outside " + min
                    + ".." + max);
        }
        return (int) number;
    }

    private static String string(JsonObject data, String name, String id) throws RenderFailure {
        JsonElement value = data.get(name);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw new RenderFailure("unknown_target", id + ": data." + name + " is missing or not a string");
        }
        return value.getAsString();
    }

    // ---- scenes --------------------------------------------------------------------------------

    /** A prepared target; {@link #bind} gives the drawing of one pass. */
    abstract static class Scene implements Prepared {
        final String glint;

        Scene(String glint) {
            this.glint = glint;
        }

        abstract OffscreenCanvas.Scene bind(Placement placement);

        /** Half the depth range the pass needs, in canvas units. */
        abstract double depth(Placement placement, int size);
    }

    /** An inventory icon, drawn as in a slot. */
    private static final class StackScene extends Scene {
        /** Height of the slot's item above the GUI plane: 100 + the 50 of renderGuiItem, plus the model. */
        private static final double GUI_DEPTH = 100.0 + 50.0 + 40.0;
        private final ItemStack stack;

        StackScene(ItemStack stack, String glint) {
            super(glint);
            this.stack = stack;
        }

        @Override
        public Placement initialPlacement() {
            return Placement.SLOT;
        }

        @Override
        double depth(Placement placement, int size) {
            return GUI_DEPTH * 2.0 * placement.unit * size / 16.0;
        }

        @Override
        OffscreenCanvas.Scene bind(final Placement placement) {
            return new OffscreenCanvas.Scene() {
                @Override
                public void draw(int size) {
                    Minecraft mc = Minecraft.getInstance();
                    // The slots' lighting, set while the modelview is the identity, as the inventory screen does.
                    Lighting.turnOnGui();
                    GlStateManager.enableRescaleNormal();
                    GlStateManager.translatef(size / 2.0F + placement.offsetX * size,
                            size / 2.0F + placement.offsetY * size, 0.0F);
                    float scale = placement.unit * size / 16.0F;
                    GlStateManager.scalef(scale, scale, scale);
                    GlStateManager.translatef(-8.0F, -8.0F, 0.0F);
                    mc.getItemRenderer().renderGuiItem(stack, 0, 0);
                }
            };
        }
    }

    /** A block view: one or more blocks with the GUI block transform. */
    private static final class BlockScene extends Scene {
        private final List<Part> parts;
        private final float[] box;

        BlockScene(List<Part> parts, float[] box, String glint) {
            super(glint);
            this.parts = parts;
            this.box = box;
        }

        @Override
        public Placement initialPlacement() {
            double width = box[3] - box[0];
            double height = box[4] - box[1];
            double depth = box[5] - box[2];
            // Projected size of the box under the 30° / 225° camera, in blocks.
            double across = (width + depth) * COS_45;
            double tall = height * COS_30 + (width + depth) * COS_45 * SIN_30;
            return new Placement((float) (TRIAL_FILL / Math.max(across, tall)), 0.0F, 0.0F);
        }

        @Override
        double depth(Placement placement, int size) {
            double width = box[3] - box[0];
            double height = box[4] - box[1];
            double depth = box[5] - box[2];
            double radius = Math.sqrt(width * width + height * height + depth * depth) / 2.0 + 1.0;
            return 2.0 * radius * placement.unit * size;
        }

        @Override
        OffscreenCanvas.Scene bind(final Placement placement) {
            return new OffscreenCanvas.Scene() {
                @Override
                public void draw(int size) {
                    drawBlocks(parts, box, placement, size);
                }
            };
        }
    }

    private static void drawBlocks(List<Part> parts, float[] box, Placement placement, int size) {
        Minecraft mc = Minecraft.getInstance();
        Lighting.turnOnGui();
        GlStateManager.enableRescaleNormal();
        GlStateManager.enableAlphaTest();
        GlStateManager.alphaFunc(GL11.GL_GREATER, 0.1F);
        GlStateManager.enableBlend();
        GlStateManager.blendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
        GlStateManager.color4f(1.0F, 1.0F, 1.0F, 1.0F);
        // The GUI transform of block items (ItemRenderer: scale (1, 1, -1), 210° around x, -135° around y).
        float scale = placement.unit * size;
        GlStateManager.translatef(size / 2.0F + placement.offsetX * size, size / 2.0F + placement.offsetY * size,
                0.0F);
        GlStateManager.scalef(scale, scale, -scale);
        GlStateManager.rotatef(210.0F, 1.0F, 0.0F, 0.0F);
        GlStateManager.rotatef(-135.0F, 0.0F, 1.0F, 0.0F);
        GlStateManager.enableLighting();
        // The scene origin is the centre of the cells the parts take.
        GlStateManager.translatef(-(box[0] + box[3]) / 2.0F, -(box[1] + box[4]) / 2.0F, -(box[2] + box[5]) / 2.0F);
        for (Part part : parts) {
            GlStateManager.pushMatrix();
            GlStateManager.translatef(part.dx, part.dy, part.dz);
            if (part.model != null) {
                mc.getTextureManager().bind(TextureAtlas.BLOCKS_LOCATION);
                Texture atlas = mc.getTextureManager().get(TextureAtlas.BLOCKS_LOCATION);
                AbstractTexture filtered = atlas instanceof AbstractTexture ? (AbstractTexture) atlas : null;
                if (filtered != null) {
                    filtered.pushFilter(false, false);
                }
                try {
                    float r = (part.tint >> 16 & 255) / 255.0F;
                    float g = (part.tint >> 8 & 255) / 255.0F;
                    float b = (part.tint & 255) / 255.0F;
                    mc.getBlockRenderDispatcher().getModelRenderer().render(part.model, BRIGHTNESS, r, g, b);
                } finally {
                    if (filtered != null) {
                        filtered.popFilter();
                    }
                }
            } else if (part.blockEntity != null) {
                if (part.turn != null && part.turn[0] != 0.0F) {
                    GlStateManager.translatef(part.turn[1], 0.0F, part.turn[2]);
                    GlStateManager.rotatef(part.turn[0], 0.0F, 1.0F, 0.0F);
                    GlStateManager.translatef(-part.turn[1], 0.0F, -part.turn[2]);
                }
                BlockEntityRenderDispatcher.INSTANCE.render(part.blockEntity, 0.0, 0.0, 0.0, 0.0F);
                GlStateManager.enableRescaleNormal();
                GlStateManager.color4f(1.0F, 1.0F, 1.0F, 1.0F);
            }
            GlStateManager.popMatrix();
        }
    }

    /** One block of a view and how it is drawn. */
    private static final class Part {
        final BlockState state;
        final int dx;
        final int dy;
        final int dz;
        final BakedModel model;
        final int tint;
        final BlockEntity blockEntity;
        /** {angle around y, pivot x, pivot z} applied before the block entity renderer, or null. */
        final float[] turn;

        Part(BlockState state, int dx, int dy, int dz) {
            this(state, dx, dy, dz, null, 0xFFFFFF, null, null);
        }

        private Part(BlockState state, int dx, int dy, int dz, BakedModel model, int tint, BlockEntity blockEntity,
                float[] turn) {
            this.state = state;
            this.dx = dx;
            this.dy = dy;
            this.dz = dz;
            this.model = model;
            this.tint = tint;
            this.blockEntity = blockEntity;
            this.turn = turn;
        }

        Part withModel(BakedModel bakedModel, int color) {
            return new Part(state, dx, dy, dz, bakedModel, color, null, null);
        }

        Part withBlockEntity(BlockEntity entity, float[] rotation) {
            return new Part(state, dx, dy, dz, null, 0xFFFFFF, entity, rotation);
        }
    }

    /**
     * A world of one block at the origin, for the colour of a block whose colour depends on its own
     * state only (redstone wire and its power level). Air everywhere else, full light, plains.
     */
    private static final class SingleStateView implements WorldView {
        private final BlockState state;

        SingleStateView(BlockState state) {
            this.state = state;
        }

        @Override
        public BlockEntity getBlockEntity(BlockPos pos) {
            return null;
        }

        @Override
        public int getLightColor(BlockPos pos, int emitted) {
            return 15 << 20 | 15 << 4;
        }

        @Override
        public BlockState getBlockState(BlockPos pos) {
            return BlockPos.ORIGIN.equals(pos) ? state : Blocks.AIR.defaultState();
        }

        @Override
        public boolean isAir(BlockPos pos) {
            return getBlockState(pos).getBlock() == Blocks.AIR;
        }

        @Override
        public Biome getBiome(BlockPos pos) {
            return Biome.PLAINS;
        }

        @Override
        public boolean isEmpty() {
            return false;
        }

        @Override
        public int getDirectSignal(BlockPos pos, Direction direction) {
            return 0;
        }

        @Override
        public WorldGeneratorType getGeneratorType() {
            return WorldGeneratorType.DEFAULT;
        }
    }
}
