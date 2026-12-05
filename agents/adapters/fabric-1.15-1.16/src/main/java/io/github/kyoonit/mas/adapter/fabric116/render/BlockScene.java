package io.github.kyoonit.mas.adapter.fabric116.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.math.Quaternion;
import com.mojang.math.Vector3f;
import io.github.kyoonit.mas.adapter.fabric116.GameCalls;
import io.github.kyoonit.mas.adapter.fabric116.mixin.BlockEntityAccessor;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderDispatcher;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderer;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.block.EntityBlock;
import net.minecraft.world.level.block.RenderShape;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;

/**
 * A block view (RENDERING_GUIDE.md, section 7): one or more block states, each drawn as Minecraft
 * 1.16.5 draws a placed block, placed at their offsets, seen through the GUI block transform (30
 * degrees around X, 225 around Y), full-bright, with the GUI 3D item lighting.
 *
 * <ul>
 * <li>Block model ({@code RenderShape.MODEL}): the block renderer's single-block path
 * ({@code BlockRenderDispatcher.renderSingleBlock}: model of the state, tint of the block colours
 * without a level, the render type the game picks for that block).</li>
 * <li>Block entity (chest, bed, banner, head, sign, shulker box, bell, conduit, end portal…): the
 * block entity the block creates, given the studio world as its level at a position outside the
 * build height (so that every lookup of the world around it finds nothing) and the block state of
 * the view (1.16.5 reads a block entity's state from its level, which has nothing there), then the
 * data the client would receive with its chunk ({@code load} of its update tag, as
 * {@code ClientPacketListener} does: a banner draws nothing before it), drawn by its registered
 * renderer as the level renderer draws it. With a level, the renderers read the block state (a bed
 * draws one piece per part, a chest one half per side, a wall banner hangs on its wall); without one
 * they would draw the item's default. The sway of a banner is at instant 0 (BannerTimeMixin), the
 * end portal is seen from nearby (EndPortalDistanceMixin).</li>
 * </ul>
 *
 * <p>Placement model: a point of the scene lands at {@code offset + unit * position} canvas widths
 * from the canvas centre (x to the right, y down), {@code position} being in blocks, after the
 * rotation, relative to the centre of the parts' bounding box.
 */
// 1.16.5 marks its fixed-function calls (matrix stack, alpha test, rescaled normals) deprecated;
// they are what the game itself draws with in this version.
@SuppressWarnings("deprecation")
final class BlockScene implements RenderBackend.Prepared, GlCanvas.Scene {
    /** Share of the canvas taken by the bounding box in the first trial; framing then corrects it. */
    private static final float INITIAL_FILL = 0.7F;
    /**
     * Where the block entities of a view stand: below the build height of every dimension (lookups
     * there return nothing), at a position whose banner sway phase is that of the item (x·7 + y·9 +
     * z·13 ≡ 0 mod 100), within the 12 bits a packed block position gives y.
     */
    static final BlockPos SCENE_POS = new BlockPos(0, -2000, 0);

    /** The GUI transform of block items (wave 01, same as the game's block item display). */
    static Quaternion rotation() {
        Quaternion rotation = Vector3f.XP.rotationDegrees(30.0F);
        rotation.mul(Vector3f.YP.rotationDegrees(225.0F));
        return rotation;
    }

    /** One block of the view: its state and its offset in blocks (x east, y up, z south). */
    static final class Part {
        private final BlockState state;
        private final int dx;
        private final int dy;
        private final int dz;

        Part(BlockState state, int dx, int dy, int dz) {
            this.state = state;
            this.dx = dx;
            this.dy = dy;
            this.dz = dz;
        }

        BlockState state() {
            return state;
        }

        int dx() {
            return dx;
        }

        int dy() {
            return dy;
        }

        int dz() {
            return dz;
        }
    }

    private final List<Part> parts;
    private final List<BlockEntity> blockEntities = new ArrayList<>();
    private final float centerX;
    private final float centerY;
    private final float centerZ;
    private final Placement initial;

    BlockScene(List<Part> parts) throws RenderFailure {
        this.parts = Collections.unmodifiableList(new ArrayList<>(parts));
        Minecraft mc = Minecraft.getInstance();
        int minX = Integer.MAX_VALUE;
        int minY = Integer.MAX_VALUE;
        int minZ = Integer.MAX_VALUE;
        int maxX = Integer.MIN_VALUE;
        int maxY = Integer.MIN_VALUE;
        int maxZ = Integer.MIN_VALUE;
        for (Part part : this.parts) {
            blockEntities.add(blockEntity(mc, part.state()));
            minX = Math.min(minX, part.dx());
            minY = Math.min(minY, part.dy());
            minZ = Math.min(minZ, part.dz());
            maxX = Math.max(maxX, part.dx() + 1);
            maxY = Math.max(maxY, part.dy() + 1);
            maxZ = Math.max(maxZ, part.dz() + 1);
        }
        this.centerX = (minX + maxX) / 2.0F;
        this.centerY = (minY + maxY) / 2.0F;
        this.centerZ = (minZ + maxZ) / 2.0F;
        // Extent of the turned bounding box on the canvas, in blocks.
        Quaternion rotation = rotation();
        float extentX = 0.0F;
        float extentY = 0.0F;
        for (int i = 0; i < 8; i++) {
            Vector3f corner = new Vector3f(((i & 1) == 0 ? minX : maxX) - centerX,
                    ((i & 2) == 0 ? minY : maxY) - centerY, ((i & 4) == 0 ? minZ : maxZ) - centerZ);
            corner.transform(rotation);
            extentX = Math.max(extentX, 2.0F * Math.abs(corner.x()));
            extentY = Math.max(extentY, 2.0F * Math.abs(corner.y()));
        }
        this.initial = new Placement(INITIAL_FILL / Math.max(extentX, extentY), 0.0F, 0.0F);
    }

    /** The block entity drawn for {@code state}, or null when its block has none or no renderer draws it. */
    private static BlockEntity blockEntity(Minecraft mc, BlockState state) throws RenderFailure {
        if (!(state.getBlock() instanceof EntityBlock)) {
            return null;
        }
        BlockEntity blockEntity = ((EntityBlock) state.getBlock()).newBlockEntity(mc.level);
        if (blockEntity == null) {
            return null;
        }
        blockEntity.setLevelAndPosition(mc.level, SCENE_POS);
        ((BlockEntityAccessor) blockEntity).mas$setBlockState(state);
        BlockEntityRenderer<BlockEntity> renderer = BlockEntityRenderDispatcher.instance.getRenderer(blockEntity);
        if (renderer == null) {
            return null;
        }
        try {
            // The data a client receives with the chunk of a placed block (ClientPacketListener).
            GameCalls.loadBlockEntity(blockEntity, state, blockEntity.getUpdateTag());
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "the block entity of " + GameFacts.serialize(state)
                    + " cannot load its own data: " + failure, failure);
        }
        return blockEntity;
    }

    List<Part> parts() {
        return parts;
    }

    /** True when part {@code index} draws something: a block model or a block entity renderer. */
    boolean drawsSomething(int index) {
        return parts.get(index).state().getRenderShape() == RenderShape.MODEL || blockEntities.get(index) != null;
    }

    /** True when part {@code index} has a block entity renderer. */
    boolean hasBlockEntity(int index) {
        return blockEntities.get(index) != null;
    }

    List<BlockEntity> blockEntities() {
        return Collections.unmodifiableList(blockEntities);
    }

    @Override
    public Placement initialPlacement() {
        return initial;
    }

    @Override
    public void light() {
        Lighting.setupFor3DItems();
    }

    @Override
    public boolean glintOff() {
        return false;
    }

    @Override
    public void draw(PoseStack pose, MultiBufferSource.BufferSource buffers, int canvas, Placement placement) {
        Minecraft mc = Minecraft.getInstance();
        float scale = placement.unit * canvas;
        // As a block item in a slot: translation, y flip and scale in the fixed-function model view
        // (kept by the canvas until its buffers are drawn), the turn in the pose.
        RenderSystem.translatef(canvas / 2.0F + placement.offsetX * canvas,
                canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        RenderSystem.scalef(1.0F, -1.0F, 1.0F);
        RenderSystem.scalef(scale, scale, scale);
        pose.pushPose();
        pose.mulPose(rotation());
        pose.translate(-centerX, -centerY, -centerZ);
        for (int i = 0; i < parts.size(); i++) {
            Part part = parts.get(i);
            pose.pushPose();
            pose.translate(part.dx(), part.dy(), part.dz());
            if (part.state().getRenderShape() == RenderShape.MODEL) {
                mc.getBlockRenderer().renderSingleBlock(part.state(), pose, buffers, GameFacts.FULL_BRIGHT,
                        OverlayTexture.NO_OVERLAY);
            }
            BlockEntity blockEntity = blockEntities.get(i);
            if (blockEntity != null) {
                // The level renderer's path, without its distance check.
                BlockEntityRenderDispatcher.instance.renderItem(blockEntity, pose, buffers, GameFacts.FULL_BRIGHT,
                        OverlayTexture.NO_OVERLAY);
            }
            pose.popPose();
        }
        pose.popPose();
    }
}
