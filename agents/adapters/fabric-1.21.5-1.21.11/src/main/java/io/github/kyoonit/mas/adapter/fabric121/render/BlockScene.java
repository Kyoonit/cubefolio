package io.github.kyoonit.mas.adapter.fabric121.render;

import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.Minecraft;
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
 * 3D item lighting. Each part is drawn as the level of its version draws that block ({@link Draw}):
 *
 * <ul>
 * <li>its block model when its render shape is {@code MODEL}, exactly as the game's single block
 * path ({@code BlockRenderDispatcher#renderSingleBlock}: the state's block model, the state's render
 * layer, the default tint of its block colour);</li>
 * <li>its block entity model when the block has a block entity with a renderer (chests, beds, signs,
 * banners, heads, end portals...): a block entity of that state, placed in the studio world but
 * never added to it, drawn by the game's block entity renderer. 1.21.5 to 1.21.11 have no
 * state-aware special block model (26.x has): this is the only game path that draws a double chest,
 * the two halves of a bed or a wall sign by their block state.</li>
 * </ul>
 *
 * <p>The block entity is drawn independent of the world around it, as the level would show it at
 * full light and at instant 0: full-bright light, and a banner's wave at phase 0 (the game derives
 * it from the position and the game time, which runs even when the daylight cycle is stopped).
 *
 * <p>Placement model: a point of the scene lands at {@code offset + unit * position} canvas widths
 * from the canvas centre (x to the right, y down), {@code position} being in blocks, after the
 * rotation, relative to the centre of the parts' bounding box.
 */
final class BlockScene implements RenderBackend.Prepared, GpuCanvas.Scene {
    /** The GUI transform of block items (wave 01, same as the game's block item display). */
    static final Quaternionfc ROTATION = new Quaternionf().rotationXYZ((float) Math.toRadians(30),
            (float) Math.toRadians(225), 0.0F);
    /** Share of the canvas taken by the bounding box in the first trial; framing then corrects it. */
    private static final float INITIAL_FILL = 0.7F;
    /**
     * Where the block entities of a view stand in the studio world: high above the spawn platform of
     * the void world, among unloaded air, so that a neighbour lookup (chest, bed) finds nothing.
     */
    private static final BlockPos STUDIO_POS = new BlockPos(0, 192, 0);

    /** One block of the view: its state and its offset in blocks (x east, y up, z south). */
    record Part(BlockState state, int dx, int dy, int dz) {
    }

    private final List<Part> parts;
    /** The block entity view of each part, or null. */
    private final List<Draw.BlockEntityView> blockEntities = new ArrayList<>();
    private final float centerX;
    private final float centerY;
    private final float centerZ;
    private final Placement initial;

    BlockScene(List<Part> parts) {
        this.parts = List.copyOf(parts);
        int minX = Integer.MAX_VALUE;
        int minY = Integer.MAX_VALUE;
        int minZ = Integer.MAX_VALUE;
        int maxX = Integer.MIN_VALUE;
        int maxY = Integer.MIN_VALUE;
        int maxZ = Integer.MIN_VALUE;
        for (Part part : this.parts) {
            blockEntities.add(blockEntityView(part));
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

    List<Part> parts() {
        return parts;
    }
    /**
     * The game's renderer for the block entity of {@code state}, or null when the block has none or
     * the game draws none for it.
     */
    static Object blockEntityRenderer(BlockState state) {
        BlockEntity entity = newBlockEntity(state, STUDIO_POS);
        return entity == null ? null : Draw.blockEntityRenderer(entity);
    }

    private static BlockEntity newBlockEntity(BlockState state, BlockPos pos) {
        if (!(state.getBlock() instanceof EntityBlock block)) {
            return null;
        }
        BlockEntity entity = block.newBlockEntity(pos, state);
        return entity == null || !entity.getType().isValid(state) ? null : entity;
    }

    private static Draw.BlockEntityView blockEntityView(Part part) {
        BlockPos pos = STUDIO_POS.offset(part.dx(), part.dy(), part.dz());
        BlockEntity entity = newBlockEntity(part.state(), pos);
        if (entity == null || Draw.blockEntityRenderer(entity) == null) {
            return null;
        }
        // In the studio world so that the renderer reads the block state (a chest without a level is
        // drawn as a single chest facing south), but never added to it.
        entity.setLevel(Minecraft.getInstance().level);
        return Draw.BlockEntityView.of(entity);
    }

    @Override
    public Placement initialPlacement() {
        return initial;
    }

    @Override
    public StudioLight lighting() {
        return StudioLight.ITEMS_3D;
    }

    @Override
    public boolean glintFrozen() {
        return false;
    }

    @Override
    public void draw(PoseStack pose, int canvas, Placement placement) {
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        pose.scale(scale, -scale, scale);
        pose.mulPose(ROTATION);
        pose.translate(-centerX, -centerY, -centerZ);
        for (int i = 0; i < parts.size(); i++) {
            Part part = parts.get(i);
            BlockState state = part.state();
            pose.pushPose();
            pose.translate((float) part.dx(), (float) part.dy(), (float) part.dz());
            if (state.getRenderShape() == RenderShape.MODEL) {
                Draw.blockModel(state, pose);
            }
            Draw.BlockEntityView blockEntity = blockEntities.get(i);
            if (blockEntity != null) {
                blockEntity.draw(pose);
            }
            pose.popPose();
        }
        pose.popPose();
    }
}
