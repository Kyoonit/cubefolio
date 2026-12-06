package io.github.kyoonit.mas.adapter.fabric1212.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.ItemBlockRenderTypes;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.block.BlockRenderDispatcher;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderer;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.block.EntityBlock;
import net.minecraft.world.level.block.RenderShape;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import org.joml.Quaternionf;
import org.joml.Quaternionfc;
import org.joml.Vector3f;

/**
 * A block view (RENDERING_GUIDE.md, section 7): one or more block states placed at their offsets,
 * seen through the GUI block transform (30 degrees around X, 225 around Y), full-bright, with the GUI
 * 3D item lighting. Each part is drawn as the level of 1.21.2 to 1.21.4 draws that block:
 *
 * <ul>
 * <li>its block model when its render shape is {@code MODEL}: the model half of the game's single
 * block path ({@code BlockRenderDispatcher.renderSingleBlock}: the state's block model, the state's
 * render type, the default tint of its block colour). The other half of that path is not taken: in
 * 1.21.4 it adds the block's special item model ({@code SpecialBlockModelRenderer.renderByBlock}, a
 * single chest facing south), in 1.21.2 and 1.21.3 the block entity item renderer for
 * {@code ENTITYBLOCK_ANIMATED} shapes (the same single chest);</li>
 * <li>its block entity model when the block has a block entity with a renderer (chests, beds, signs,
 * banners, heads, end portals...): a block entity of that state, given the studio world as its level
 * at a position outside the build height (so that every lookup of the world around it finds
 * nothing) but never added to it, drawn by its registered renderer as the level renderer draws it
 * ({@code BlockEntityRenderer.render}, without the distance check). With a level, the renderers read
 * the block state (a bed draws one piece per part, a chest one half per side, a wall banner hangs on
 * its wall); without one they would draw the item's default.</li>
 * </ul>
 *
 * <p>The drawing is made independent of the world around it, as the level would show it at full
 * light and at instant 0: full-bright light (also for a renderer that reads the level's light,
 * LevelLightMixin), and a banner's wave at phase 0 (BannerTimeMixin: the game derives it from the
 * position, here one of phase 0, and the game time, which runs even when the daylight cycle is
 * stopped).
 *
 * <p>Placement model: a point of the scene lands at {@code offset + unit * position} canvas widths
 * from the canvas centre (x to the right, y down), {@code position} being in blocks, after the
 * rotation, relative to the centre of the parts' bounding box.
 */
final class BlockScene implements RenderBackend.Prepared, GlCanvas.Scene {
    /** The GUI transform of block items (wave 01, same as the game's block item display). */
    static final Quaternionfc ROTATION = new Quaternionf().rotationXYZ((float) Math.toRadians(30),
            (float) Math.toRadians(225), 0.0F);
    /** Share of the canvas taken by the bounding box in the first trial; framing then corrects it. */
    private static final float INITIAL_FILL = 0.7F;
    /**
     * Where the block entities of a view stand: below the build height of every dimension (lookups
     * there return nothing), at a position whose banner sway phase is that of the item (x·7 + y·9 +
     * z·13 ≡ 0 mod 100), within the 12 bits a packed block position gives y.
     */
    static final BlockPos SCENE_POS = new BlockPos(0, -2000, 0);

    /** One block of the view: its state and its offset in blocks (x east, y up, z south). */
    record Part(BlockState state, int dx, int dy, int dz) {
    }

    private final List<Part> parts;
    /** The block entity of each part, or null. */
    private final List<BlockEntity> blockEntities = new ArrayList<>();
    private final float centerX;
    private final float centerY;
    private final float centerZ;
    private final Placement initial;

    BlockScene(List<Part> parts) {
        this.parts = List.copyOf(parts);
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
        float extentX = 0.0F;
        float extentY = 0.0F;
        Vector3f corner = new Vector3f();
        for (int i = 0; i < 8; i++) {
            corner.set(((i & 1) == 0 ? minX : maxX) - centerX, ((i & 2) == 0 ? minY : maxY) - centerY,
                    ((i & 4) == 0 ? minZ : maxZ) - centerZ);
            ROTATION.transform(corner);
            extentX = Math.max(extentX, 2.0F * Math.abs(corner.x));
            extentY = Math.max(extentY, 2.0F * Math.abs(corner.y));
        }
        this.initial = new Placement(INITIAL_FILL / Math.max(extentX, extentY), 0.0F, 0.0F);
    }

    /**
     * The game's renderer for the block entity of {@code state}, or null when the block has none or
     * the game draws none for it.
     */
    static BlockEntityRenderer<BlockEntity> blockEntityRenderer(BlockState state) {
        BlockEntity entity = newBlockEntity(state);
        return entity == null ? null : Minecraft.getInstance().getBlockEntityRenderDispatcher().getRenderer(entity);
    }

    private static BlockEntity newBlockEntity(BlockState state) {
        if (!(state.getBlock() instanceof EntityBlock block)) {
            return null;
        }
        BlockEntity entity = block.newBlockEntity(SCENE_POS, state);
        return entity == null || !entity.getType().isValid(state) ? null : entity;
    }

    /** The block entity drawn for {@code state}, or null when its block has none or no renderer draws it. */
    private static BlockEntity blockEntity(Minecraft mc, BlockState state) {
        BlockEntity entity = newBlockEntity(state);
        if (entity == null || mc.getBlockEntityRenderDispatcher().getRenderer(entity) == null) {
            return null;
        }
        // In the studio world so that the renderer reads the block state (a chest without a level is
        // drawn as a single chest facing south), but never added to it.
        entity.setLevel(mc.level);
        return entity;
    }

    List<Part> parts() {
        return parts;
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
    public boolean glintFrozen() {
        return false;
    }

    @Override
    public boolean glintOff() {
        return false;
    }

    @Override
    public void draw(PoseStack pose, MultiBufferSource.BufferSource buffers, int canvas, Placement placement) {
        Minecraft mc = Minecraft.getInstance();
        BlockRenderDispatcher blocks = mc.getBlockRenderer();
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        // As GuiGraphics.renderItem of these versions: the y flip by a negative scale (normals flipped with it).
        pose.scale(scale, -scale, scale);
        pose.mulPose(new Quaternionf(ROTATION));
        pose.translate(-centerX, -centerY, -centerZ);
        for (int i = 0; i < parts.size(); i++) {
            Part part = parts.get(i);
            BlockState state = part.state();
            pose.pushPose();
            pose.translate((float) part.dx(), (float) part.dy(), (float) part.dz());
            if (state.getRenderShape() == RenderShape.MODEL) {
                // BlockRenderDispatcher.renderSingleBlock, its block model half.
                int tint = mc.getBlockColors().getColor(state, null, null, 0);
                blocks.getModelRenderer().renderModel(pose.last(),
                        buffers.getBuffer(ItemBlockRenderTypes.getRenderType(state)), state, blocks.getBlockModel(state),
                        (tint >> 16 & 0xFF) / 255.0F, (tint >> 8 & 0xFF) / 255.0F, (tint & 0xFF) / 255.0F,
                        GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY);
            }
            BlockEntity blockEntity = blockEntities.get(i);
            if (blockEntity != null) {
                // The level renderer's path (BlockEntityRenderDispatcher.render), without its distance
                // check and with full light; partial tick 0.
                BlockEntityRenderer<BlockEntity> renderer = mc.getBlockEntityRenderDispatcher().getRenderer(blockEntity);
                if (renderer != null) {
                    renderer.render(blockEntity, 0.0F, pose, buffers, GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY);
                }
            }
            pose.popPose();
        }
        pose.popPose();
    }
}
