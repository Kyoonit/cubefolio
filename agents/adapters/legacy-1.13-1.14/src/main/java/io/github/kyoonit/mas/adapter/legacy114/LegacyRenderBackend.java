package io.github.kyoonit.mas.adapter.legacy114;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.github.kyoonit.mas.adapter.legacy114.mixin.BlockEntityAccessor;
import io.github.kyoonit.mas.adapter.legacy114.mixin.BlockEntityRenderDispatcherAccessor;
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
import net.minecraft.block.Block;
import net.minecraft.block.EndGatewayBlock;
import net.minecraft.block.EndPortalBlock;
import net.minecraft.block.LiquidBlock;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.entity.BlockEntityProvider;
import net.minecraft.block.state.BlockState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.RenderType;
import net.minecraft.client.render.block.entity.BlockEntityRenderDispatcher;
import net.minecraft.client.render.model.block.BakedModel;
import net.minecraft.client.render.texture.AbstractTexture;
import net.minecraft.client.render.texture.Texture;
import net.minecraft.client.render.texture.TextureAtlas;
import net.minecraft.client.world.color.BlockColors;
import net.minecraft.client.world.color.FoliageColors;
import net.minecraft.client.world.color.GrassColors;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.SnbtParser;
import net.minecraft.resource.Identifier;
import net.minecraft.util.math.BlockPos;
import net.minecraft.world.biome.Biomes;
import org.lwjgl.opengl.GL11;

/**
 * {@link RenderBackend} of Minecraft 1.13 and 1.14: every image comes from the game's own drawing
 * code, on the render thread, into an off-screen target ({@link OffscreenCanvas}).
 * <ul>
 * <li>{@code inventory}: {@code ItemRenderer.renderGuiItem(null, stack, 0, 0)}, the path of the
 * inventory slots, with the GUI item lighting; the model overrides (compass, clock, bow, shield…)
 * are resolved for no entity, as for an item outside any hand, so the icon does not depend on the
 * studio player; chests, banners, beds, shulker boxes, heads, the shield, the trident and the conduit
 * go through the game's block entity item renderer, as in the inventory.</li>
 * <li>{@code blockstate}: the GUI block transform (30° down, 225° around the vertical) and the GUI
 * lighting; a model block is drawn by {@code BlockModelRenderer.render(state, model, brightness, r,
 * g, b)}, the game's out-of-world block path, coloured as {@code BlockColors} colours a block out of a
 * world. A block with a block entity also gets the block entity it creates, given the studio world
 * at a position outside the build height (every lookup of the world around it finds nothing), the
 * block state of the view (which it would otherwise read from the world), and the data a client
 * receives with the chunk of a placed block ({@code readNbt} of its {@code toNbt()}: a banner draws
 * nothing before it), drawn by its registered renderer as the world renderer draws it: a bed one
 * piece per part, a chest one half per side, a wall sign, banner or head on its wall. The banner's
 * sway is at instant 0 ({@code BannerRendererMixin}). Air and the moving piston draw nothing (the
 * engine then reports {@code empty_render}).</li>
 * <li>{@code entity}: the game's entity renderer along the inventory screen's path, see
 * {@link EntityStudio114}.</li>
 * </ul>
 * There is no substitute drawing (I-1): what these versions draw only inside a world (water, lava,
 * the bubble column: the world's fluid renderer; the end portal and gateway, whose background
 * follows the camera and the clock) is refused with {@code unsupported}.
 */
final class LegacyRenderBackend implements RenderBackend {
    /** Brightness of the game's out-of-world block path (falling blocks, minecart contents). */
    private static final float BRIGHTNESS = 1.0F;
    /** Fraction of the canvas the scene takes in the trial render; the engine then frames it. */
    private static final float TRIAL_FILL = 0.75F;
    private static final double COS_30 = Math.cos(Math.toRadians(30.0));
    private static final double SIN_30 = 0.5;
    private static final double COS_45 = Math.sqrt(0.5);
    /**
     * Where the block entities of a view stand: below the build height (lookups there return
     * nothing), at a position whose banner sway phase is that of the item (x·7 + y·9 + z·13 ≡ 0 mod
     * 100), as in {@code fabric-1.15-1.16}.
     */
    static final BlockPos SCENE_POS = new BlockPos(0, -2000, 0);

    private final LegacyEnumerator enumerator;
    private final OffscreenCanvas canvas;
    /** The session log: a block drawn white because its colour could not be read says so there. */
    private final LegacyEnumerator.Log log;

    LegacyRenderBackend(LegacyEnumerator.Log log) {
        Assemblies114 assemblies = new Assemblies114(AssemblyCatalog.load().assemblies());
        if (!assemblies.unknownPredicates().isEmpty()) {
            log.log("warn", "assemblies without a predicate in this agent match no block: "
                    + assemblies.unknownPredicates());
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
                return EntityStudio114.prepare(target);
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
        if (target instanceof EntityStudio114.EntityScene) {
            try {
                ((EntityStudio114.EntityScene) target).release();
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
        Identifier key = VariantProps.identifier(target.id);
        Item item = key == null ? null : GameRegistries.item(key);
        if (item == null) {
            throw new RenderFailure("unknown_target", "no item " + target.id + " in this version");
        }
        ItemStack stack = new ItemStack(item);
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
        for (Part part : parts) {
            Block block = part.state.getBlock();
            RenderType type = block.getRenderType(part.state);
            String id = BlockStates114.id(block);
            if (block instanceof LiquidBlock) {
                throw new RenderFailure("unsupported", id + " is drawn only by the world's fluid renderer");
            }
            if (block instanceof EndPortalBlock || block instanceof EndGatewayBlock) {
                throw new RenderFailure("unsupported", id + ": its background follows the camera and the world"
                        + " clock, and only a world draws it");
            }
            BakedModel model = null;
            int tint = 0xFFFFFF;
            if (type == RenderType.MODEL) {
                model = mc.getBlockRenderDispatcher().getModel(part.state);
                if (model == null) {
                    throw new RenderFailure("game_error", "the game has no model for "
                            + BlockStates114.serialize(part.state));
                }
                tint = tint(part.state, log);
            }
            BlockEntity blockEntity = blockEntity(mc, part.state);
            if (model == null && blockEntity == null) {
                if (!block.getFluidState(part.state).isEmpty()) {
                    // The bubble column: a block of water drawn by the fluid renderer only.
                    throw new RenderFailure("unsupported", id + " is drawn only by the world's fluid renderer");
                }
                if (type == RenderType.ENTITYBLOCK_ANIMATED) {
                    throw new RenderFailure("unsupported", id + " is drawn only by a block entity it does not"
                            + " create here");
                }
                // Air and the moving piston (whose block entity only a moving piston creates): nothing
                // to draw, the engine reports empty_render.
                continue;
            }
            drawn.add(part.drawn(model, tint, blockEntity));
        }
        return new BlockScene(drawn, bounds(parts), target.glint);
    }

    /**
     * The block entity drawn for {@code state}, or null when its block has none or no renderer draws
     * it: given the studio world, {@link #SCENE_POS}, the view's state, then the data of a placed
     * block's chunk.
     */
    private static BlockEntity blockEntity(Minecraft mc, BlockState state) throws RenderFailure {
        if (!(state.getBlock() instanceof BlockEntityProvider)) {
            return null;
        }
        if (mc.world == null) {
            throw new RenderFailure("game_error", "the studio world is not loaded");
        }
        BlockEntity blockEntity = ((BlockEntityProvider) state.getBlock()).createBlockEntity(mc.world);
        if (blockEntity == null || BlockEntityRenderDispatcher.INSTANCE.getRenderer(blockEntity) == null) {
            return null;
        }
        blockEntity.setWorld(mc.world);
        blockEntity.setPos(SCENE_POS);
        ((BlockEntityAccessor) blockEntity).mas$setBlockState(state);
        try {
            // The data a client receives with the chunk of a placed block.
            blockEntity.readNbt(blockEntity.toNbt());
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "the block entity of " + BlockStates114.serialize(state)
                    + " cannot load its own data: " + failure, failure);
        }
        return blockEntity;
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
                    parts.add(new Part(BlockStates114.parse(string(part, "state", target.id)), xyz.get(0).getAsInt(),
                            xyz.get(1).getAsInt(), xyz.get(2).getAsInt()));
                }
            } else {
                parts.add(new Part(BlockStates114.parse(string(target.data, "state", target.id)), 0, 0, 0));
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
     * Colour of the tinted quads of a block view, as the game colours the block out of a world:
     * {@code BlockColors.get(state, null, null, 0)} (grass at {@code GrassColors(0.5, 1.0)}, leaves
     * and vines at the default foliage colour, stems by their age, redstone wire by its power). A
     * block that the game colours only inside a world, by its biome (sugar cane, the upper halves of
     * tall grass and large fern: -1 out of a world), takes the default colour the inventory gives
     * grass or leaves, as the older agents do, not white; any other -1 is white.
     */
    private static int tint(BlockState state, LegacyEnumerator.Log log) {
        BlockColors colors = Minecraft.getInstance().getBlockColors();
        int inventory = colors.get(state, null, null, 0);
        if (inventory != -1) {
            return inventory & 0xFFFFFF;
        }
        try {
            int world = GameCalls.worldColor(state);
            if (world == Biomes.PLAINS.getGrassColor(BlockPos.ORIGIN)) {
                return GrassColors.getColor(0.5D, 1.0D);
            }
            if (world == Biomes.PLAINS.getFoliageColor(BlockPos.ORIGIN)) {
                return FoliageColors.getDefaultColor();
            }
        } catch (RuntimeException failure) {
            // A block whose world colour needs more than its own state stays white, and says so.
            log.log("debug", BlockStates114.serialize(state) + ": no world colour out of a world (" + failure
                    + "), its tinted faces are drawn white");
        }
        return 0xFFFFFF;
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
     * gives them only while a world is drawn. A studio render may happen before the studio world is
     * drawn: give them the game's own, once.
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
                    Gl.lightingGui();
                    Gl.enableRescaleNormal();
                    Gl.translate(size / 2.0F + placement.offsetX * size, size / 2.0F + placement.offsetY * size,
                            0.0F);
                    float scale = placement.unit * size / 16.0F;
                    Gl.scale(scale, scale, scale);
                    Gl.translate(-8.0F, -8.0F, 0.0F);
                    // No entity: the model overrides read none (compass, clock, bow...), as outside a hand.
                    mc.getItemRenderer().renderGuiItem(null, stack, 0, 0);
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
        Gl.lightingGui();
        Gl.enableRescaleNormal();
        Gl.enableAlphaTest();
        Gl.alphaFunc(GL11.GL_GREATER, 0.1F);
        Gl.enableBlend();
        Gl.blendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
        Gl.color(1.0F, 1.0F, 1.0F, 1.0F);
        // The GUI transform of block items (ItemRenderer: scale (1, 1, -1), 210° around x, -135° around y).
        float scale = placement.unit * size;
        Gl.translate(size / 2.0F + placement.offsetX * size, size / 2.0F + placement.offsetY * size, 0.0F);
        Gl.scale(scale, scale, -scale);
        Gl.rotate(210.0F, 1.0F, 0.0F, 0.0F);
        Gl.rotate(-135.0F, 0.0F, 1.0F, 0.0F);
        Gl.enableLighting();
        // The scene origin is the centre of the cells the parts take.
        Gl.translate(-(box[0] + box[3]) / 2.0F, -(box[1] + box[4]) / 2.0F, -(box[2] + box[5]) / 2.0F);
        for (Part part : parts) {
            Gl.pushMatrix();
            Gl.translate(part.dx, part.dy, part.dz);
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
                    // The state picks the quads of multipart models (fences, panes, walls, wire).
                    mc.getBlockRenderDispatcher().getModelRenderer().render(part.state, part.model, BRIGHTNESS, r, g,
                            b);
                } finally {
                    if (filtered != null) {
                        filtered.popFilter();
                    }
                }
            }
            if (part.blockEntity != null) {
                // The world renderer's path without its distance and block checks.
                BlockEntityRenderDispatcher.INSTANCE.render(part.blockEntity, 0.0, 0.0, 0.0, 0.0F, -1, true);
                Gl.enableRescaleNormal();
                Gl.color(1.0F, 1.0F, 1.0F, 1.0F);
            }
            Gl.popMatrix();
        }
    }

    /** One block of a view and how it is drawn. */
    private static final class Part {
        final BlockState state;
        final int dx;
        final int dy;
        final int dz;
        /** The block's model, or null when the block has no model of its own (its block entity draws it). */
        final BakedModel model;
        final int tint;
        final BlockEntity blockEntity;

        Part(BlockState state, int dx, int dy, int dz) {
            this(state, dx, dy, dz, null, 0xFFFFFF, null);
        }

        private Part(BlockState state, int dx, int dy, int dz, BakedModel model, int tint, BlockEntity blockEntity) {
            this.state = state;
            this.dx = dx;
            this.dy = dy;
            this.dz = dz;
            this.model = model;
            this.tint = tint;
            this.blockEntity = blockEntity;
        }

        Part drawn(BakedModel bakedModel, int color, BlockEntity entity) {
            return new Part(state, dx, dy, dz, bakedModel, color, entity);
        }
    }
}
