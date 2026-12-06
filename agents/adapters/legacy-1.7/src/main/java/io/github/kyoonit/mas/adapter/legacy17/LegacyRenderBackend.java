package io.github.kyoonit.mas.adapter.legacy17;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.github.kyoonit.mas.adapter.legacy17.mixin.BlockEntityRenderDispatcherAccessor;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.util.List;
import java.util.Set;
import net.minecraft.block.Block;
import net.minecraft.block.LiquidBlock;
import net.minecraft.block.SignBlock;
import net.minecraft.block.SkullBlock;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.entity.SignBlockEntity;
import net.minecraft.block.entity.SkullBlockEntity;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.BlockRenderer;
import net.minecraft.client.render.block.entity.BlockEntityRenderDispatcher;
import net.minecraft.client.render.entity.ItemRenderer;
import net.minecraft.client.render.platform.GLX;
import net.minecraft.client.render.platform.Lighting;
import net.minecraft.client.render.texture.TextureAtlas;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtElement;
import net.minecraft.nbt.SnbtParser;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;

/**
 * {@link RenderBackend} of Minecraft 1.7.10: every image comes from the game's own drawing code, on
 * the render thread, into an off-screen target ({@link OffscreenCanvas}).
 * <ul>
 * <li>{@code inventory}: {@code ItemRenderer.renderGuiItemWithEnchantmentGlint}, the path of the
 * inventory slots (the item, then its glint), with the slots' lighting and depth.</li>
 * <li>{@code blockstate}: the GUI block transform of 1.7.10's {@code ItemRenderer.renderGuiItem}
 * (scale (1, 1, -1), 210° around x, 45° then -90° around y) and the GUI lighting; the block is drawn
 * by {@code BlockRenderer.renderAsItem}, the game's out-of-world block path (held items, minecart
 * contents, endermen), for the render types that path draws; a sign and a head by their block
 * entity renderer, placed as the game places the chest it draws on that path; air draws nothing (the
 * engine then reports {@code empty_render}).</li>
 * <li>{@code entity}: the game's entity renderer along the inventory screen's path, see
 * {@link EntityStudio17}.</li>
 * </ul>
 * There is no substitute drawing (I-1): what 1.7.10 draws only inside a world (liquids, doors, beds,
 * redstone wire, fire and every other render type {@code renderAsItem} does not draw) is refused with
 * {@code unsupported}.
 */
final class LegacyRenderBackend implements RenderBackend {
    /** Brightness of the game's out-of-world block path, as the inventory uses it. */
    private static final float BRIGHTNESS = 1.0F;
    /** Fraction of the canvas the scene takes in the trial render; the engine then frames it. */
    private static final float TRIAL_FILL = 0.75F;
    private static final double COS_30 = Math.cos(Math.toRadians(30.0));
    private static final double SIN_30 = 0.5;
    private static final double COS_45 = Math.sqrt(0.5);
    /** Depth of the slot's items, as InventoryMenuScreen sets it before drawing a slot. */
    private static final float SLOT_Z = 100.0F;
    /**
     * The alpha test of the item slots of 1.7 (GL_GREATER 0.1, the game's alpha function everywhere in
     * the GUI), which {@link StackScene} sets with blending off, as the inventory screens leave it before
     * their slots. 1.7's {@code ItemRenderer.renderGuiItem} then sets its own blending: on for a flat
     * or layered icon (source alpha, one minus source alpha; the alpha written is the source's), and by
     * render layer, with its own alpha function, for a block icon (1.7.2: on for every icon, block ones
     * included, with the slots' alpha function). The hotbar draws them the same way. A layered icon of
     * 1.7.2 leaves the alpha test off behind it; the slots' own state is the screen's, set here.
     */
    private static final float SLOT_ALPHA_TEST = 0.1F;

    /**
     * Whether a flat icon's texel of this alpha (0 to 255) is drawn opaque in a slot: a texel at 0.1 or
     * below fails the alpha test, and the icon being blended over the slot, any alpha below 255 lets
     * the slot show through. An icon whose texels are all 255 fills its slot opaque (lava): the
     * {@code opaqueSprite} hint ({@link OpaqueSprites}).
     */
    static boolean drawnOpaqueInSlot(int alpha) {
        return alpha / 255.0F > SLOT_ALPHA_TEST && alpha == 255;
    }

    private final LegacyEnumerator enumerator;
    private final OffscreenCanvas canvas;
    /** The renderer of the GUI's items: a new one, as {@code Screen} makes its own. */
    private final ItemRenderer itemRenderer;
    /** The block renderer of the out-of-world path, without a world, as the item renderer's own. */
    private final BlockRenderer blockRenderer;

    LegacyRenderBackend(LegacyEnumerator.Log log) {
        enumerator = new LegacyEnumerator(log);
        canvas = new OffscreenCanvas();
        itemRenderer = new ItemRenderer();
        blockRenderer = new BlockRenderer();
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
                return prepareBlock(target);
            } else if ("entity".equals(target.render)) {
                return EntityStudio17.prepare(target);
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
        if (target instanceof EntityStudio17.EntityScene) {
            try {
                ((EntityStudio17.EntityScene) target).release();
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

    private Prepared prepareStack(RenderTarget target) throws RenderFailure {
        if (!Item.REGISTRY.containsKey(target.id)) {
            throw new RenderFailure("unknown_target", "no item " + target.id + " in this version");
        }
        Item item = (Item) Item.REGISTRY.get(target.id);
        int meta = integer(target.data, "meta", 0, Short.MAX_VALUE, target.id);
        ItemStack stack = new ItemStack(item, 1, meta);
        JsonElement nbt = target.data.get("nbt");
        if (nbt != null && !nbt.isJsonNull()) {
            String text = nbt.isJsonPrimitive() && nbt.getAsJsonPrimitive().isString() ? nbt.getAsString() : null;
            if (text == null) {
                throw new RenderFailure("unknown_target", target.id + ": data.nbt is not a string");
            }
            NbtElement parsed;
            try {
                parsed = SnbtParser.parse(text);
            } catch (Exception e) {
                throw new RenderFailure("unknown_target", target.id + ": data.nbt is not valid NBT: " + e.getMessage());
            }
            if (!(parsed instanceof NbtCompound)) {
                throw new RenderFailure("unknown_target", target.id + ": data.nbt is not a compound tag");
            }
            stack.setNbt((NbtCompound) parsed);
        }
        return new StackScene(itemRenderer, stack, target.glint);
    }

    // ---- block views ---------------------------------------------------------------------------

    private Prepared prepareBlock(RenderTarget target) throws RenderFailure {
        if (!Block.REGISTRY.containsKey(target.id)) {
            throw new RenderFailure("unknown_target", "no block " + target.id + " in this version");
        }
        Block block = (Block) Block.REGISTRY.get(target.id);
        int meta = integer(target.data, "meta", 0, 15, target.id);
        int type = block.getRenderType();
        if (block instanceof LiquidBlock || type == 4) {
            throw new RenderFailure("unsupported", target.id + " is drawn only by the world's fluid renderer in 1.7.10");
        } else if (block instanceof SignBlock || block instanceof SkullBlock) {
            return new BlockScene(blockRenderer, block, meta, fixedBlockEntity(block, meta), target.glint);
        } else if (drawnOutOfWorld(type)) {
            return new BlockScene(blockRenderer, block, meta, null, target.glint);
        } else if (type == -1 && block.hasBlockEntity()) {
            throw new RenderFailure("unsupported", target.id + " is drawn only by its block entity renderer inside a"
                    + " world in 1.7.10");
        } else if (type == -1) {
            // Air and other invisible blocks (the moving piston): nothing to draw, the engine reports
            // empty_render.
            return new BlockScene(blockRenderer, block, meta, null, target.glint);
        }
        throw new RenderFailure("unsupported", target.id + " has render type " + type
                + ", which 1.7.10 draws only in a world");
    }

    /**
     * The render types {@code BlockRenderer.renderAsItem} draws (its branches, 1.7.10): cubes (0, 31,
     * 39, 16, 26), the cross (1), stems (19), cactus (13), chest (22), crops (6), torch (2), stairs
     * (10), dragon egg (27), fence (11), fence gate (21), wall (32), anvil (35), beacon (34) and hopper
     * (38). The lily pad's branch (23) draws nothing: it is refused like a world-only type.
     */
    static boolean drawnOutOfWorld(int type) {
        switch (type) {
            case 0:
            case 31:
            case 39:
            case 16:
            case 26:
            case 1:
            case 19:
            case 13:
            case 22:
            case 6:
            case 2:
            case 10:
            case 27:
            case 11:
            case 21:
            case 32:
            case 35:
            case 34:
            case 38:
                return true;
            default:
                return false;
        }
    }

    /**
     * Sign or head: a block entity whose block and metadata are the target's. The captured locals
     * must not be named {@code block}: inside the anonymous subclasses that name is the inherited
     * cache field {@code BlockEntity.block} (null here), which would make the sign renderer draw a
     * standing sign as a wall one.
     */
    private static BlockEntity fixedBlockEntity(final Block targetBlock, final int targetMeta) {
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
        }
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

    /**
     * The block entity renderers draw with the texture manager and the text renderer that the game
     * gives them only while a world is drawn: give them the game's own, once.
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
        /** Height of the slot's item above the GUI plane: 100 + the 50 of the glint path, plus the block. */
        private static final double GUI_DEPTH = 100.0 + 50.0 + 40.0;
        private final ItemRenderer renderer;
        private final ItemStack stack;

        StackScene(ItemRenderer renderer, ItemStack stack, String glint) {
            super(glint);
            this.renderer = renderer;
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
                    // The slots' state (InventoryMenuScreen.render): GUI lighting set while the
                    // modelview is the identity, rescaled normals, depth test, blending off (left so
                    // by renderBackground's fillGradient) and the alpha test at 0.1: set here, not
                    // inherited from whatever the frame drew before (D-199, as legacy-1.3-1.5).
                    // renderGuiItem then sets the blending of each kind of icon itself.
                    Lighting.turnOnGui();
                    GL11.glEnable(GL12.GL_RESCALE_NORMAL);
                    GL11.glDisable(GL11.GL_BLEND);
                    GL11.glEnable(GL11.GL_ALPHA_TEST);
                    GL11.glAlphaFunc(GL11.GL_GREATER, SLOT_ALPHA_TEST);
                    GL11.glTranslatef(size / 2.0F + placement.offsetX * size,
                            size / 2.0F + placement.offsetY * size, 0.0F);
                    float scale = placement.unit * size / 16.0F;
                    GL11.glScalef(scale, scale, scale);
                    GL11.glTranslatef(-8.0F, -8.0F, 0.0F);
                    renderer.zOffset = SLOT_Z;
                    try {
                        renderer.renderGuiItemWithEnchantmentGlint(mc.textRenderer, mc.getTextureManager(), stack, 0,
                                0);
                    } finally {
                        renderer.zOffset = 0.0F;
                    }
                }
            };
        }
    }

    /** A block view: one block with the GUI block transform. */
    private static final class BlockScene extends Scene {
        private final BlockRenderer renderer;
        private final Block block;
        private final int meta;
        /** The block entity drawn instead of the block (sign, head), or null. */
        private final BlockEntity blockEntity;

        BlockScene(BlockRenderer renderer, Block block, int meta, BlockEntity blockEntity, String glint) {
            super(glint);
            this.renderer = renderer;
            this.block = block;
            this.meta = meta;
            this.blockEntity = blockEntity;
        }

        @Override
        public Placement initialPlacement() {
            // Projected size of one block under the 30° / 225° camera, in blocks.
            double across = 2.0 * COS_45;
            double tall = COS_30 + 2.0 * COS_45 * SIN_30;
            return new Placement((float) (TRIAL_FILL / Math.max(across, tall)), 0.0F, 0.0F);
        }

        @Override
        double depth(Placement placement, int size) {
            double radius = Math.sqrt(3.0) / 2.0 + 1.0;
            return 2.0 * radius * placement.unit * size;
        }

        @Override
        OffscreenCanvas.Scene bind(final Placement placement) {
            return new OffscreenCanvas.Scene() {
                @Override
                public void draw(int size) {
                    drawBlock(placement, size);
                }
            };
        }

        private void drawBlock(Placement placement, int size) {
            Minecraft mc = Minecraft.getInstance();
            Lighting.turnOnGui();
            GL11.glEnable(GL12.GL_RESCALE_NORMAL);
            GL11.glEnable(GL11.GL_ALPHA_TEST);
            // The blend and alpha test renderGuiItem sets for a block of its layer.
            if (block.getRenderLayer() != 0) {
                GL11.glAlphaFunc(GL11.GL_GREATER, 0.1F);
                GL11.glEnable(GL11.GL_BLEND);
                GLX.blendFuncSeparate(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA, GL11.GL_ONE, GL11.GL_ZERO);
            } else {
                GL11.glAlphaFunc(GL11.GL_GREATER, 0.5F);
                GL11.glDisable(GL11.GL_BLEND);
            }
            GL11.glColor4f(1.0F, 1.0F, 1.0F, 1.0F);
            float scale = placement.unit * size;
            GL11.glTranslatef(size / 2.0F + placement.offsetX * size, size / 2.0F + placement.offsetY * size, 0.0F);
            // The GUI transform of block items (ItemRenderer.renderGuiItem, 1.7.10).
            GL11.glScalef(scale, scale, -scale);
            GL11.glRotatef(210.0F, 1.0F, 0.0F, 0.0F);
            GL11.glRotatef(45.0F, 0.0F, 1.0F, 0.0F);
            GL11.glRotatef(-90.0F, 0.0F, 1.0F, 0.0F);
            mc.getTextureManager().bind(TextureAtlas.BLOCKS_LOCATION);
            try {
                if (blockEntity != null) {
                    // Placed as renderAsItem places the chest it draws by its block entity renderer:
                    // a quarter turn, then the block's corner at -0.5.
                    GL11.glRotatef(90.0F, 0.0F, 1.0F, 0.0F);
                    GL11.glTranslatef(-0.5F, -0.5F, -0.5F);
                    BlockEntityRenderDispatcher.INSTANCE.render(blockEntity, 0.0, 0.0, 0.0, 0.0F);
                } else if (block.getRenderType() != -1) {
                    renderer.renderAsItem(block, meta, BRIGHTNESS);
                }
            } finally {
                GL11.glAlphaFunc(GL11.GL_GREATER, 0.1F);
                GL11.glColor4f(1.0F, 1.0F, 1.0F, 1.0F);
            }
        }
    }
}
