package io.github.kyoonit.mas.adapter.fabric121.render;

import com.mojang.blaze3d.vertex.PoseStack;
import java.util.Arrays;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.ItemBlockRenderTypes;
import net.minecraft.client.renderer.SubmitNodeStorage;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderDispatcher;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderer;
import net.minecraft.client.renderer.blockentity.state.BannerRenderState;
import net.minecraft.client.renderer.blockentity.state.BlockEntityRenderState;
import net.minecraft.client.renderer.entity.EntityRenderDispatcher;
import net.minecraft.client.renderer.entity.EntityRenderer;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.entity.state.PaintingRenderState;
import net.minecraft.client.renderer.feature.FeatureRenderDispatcher;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.state.CameraRenderState;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.Vec3;
import org.joml.Quaternionf;

/**
 * How the scenes reach the game's renderers in 1.21.9 and later: render states extracted from the
 * game objects, submitted to the game's feature dispatcher, then drawn by it ({@code renderAllFeatures})
 * as the game draws its GUI item atlas and its picture-in-picture entities. 1.21.8 and earlier draw
 * straight into the game's buffer source (the other {@code Draw}, layer-immediate).
 */
public final class Draw {
    /** True while a scene is submitted and drawn: the agent's own drawing, never the game's frame. */
    private static boolean drawing;

    private Draw() {
    }

    /** Whether the studio is drawing a scene (render thread; LevelLightMixin). */
    public static boolean drawing() {
        return drawing;
    }

    /** Runs {@code scene}'s submissions, then has the game draw them, then ends the open batches. */
    static void run(Runnable scene) {
        Minecraft mc = Minecraft.getInstance();
        FeatureRenderDispatcher features = mc.gameRenderer.getFeatureRenderDispatcher();
        drawing = true;
        try {
            scene.run();
            features.renderAllFeatures();
        } finally {
            drawing = false;
        }
        mc.renderBuffers().bufferSource().endBatch();
    }

    /** After a failure: the nodes a failed scene left must not leak into the game's next frame. */
    static void discard() {
        storage().clear();
    }

    private static SubmitNodeStorage storage() {
        return Minecraft.getInstance().gameRenderer.getFeatureRenderDispatcher().getSubmitNodeStorage();
    }

    /** An item as the game's GUI item atlas draws a slot, full-bright. */
    static void item(ItemStackRenderState state, PoseStack pose) {
        state.submit(pose, storage(), GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY, 0);
    }

    /**
     * A block model as the game's single block path draws it ({@code BlockRenderDispatcher#renderSingleBlock}:
     * the state's block model, the state's render layer, the default tint of its block colour),
     * through the dispatcher's block model nodes, full-bright.
     */
    static void blockModel(BlockState state, PoseStack pose) {
        Minecraft mc = Minecraft.getInstance();
        int tint = mc.getBlockColors().getColor(state, null, null, 0);
        storage().submitBlockModel(pose, ItemBlockRenderTypes.getRenderType(state),
                mc.getBlockRenderer().getBlockModel(state), (tint >> 16 & 0xFF) / 255.0F, (tint >> 8 & 0xFF) / 255.0F,
                (tint & 0xFF) / 255.0F, GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY, 0);
    }

    /** The game's renderer for {@code entity}, or null when the game draws none for it. */
    static Object blockEntityRenderer(BlockEntity entity) {
        return rendererOf(entity);
    }

    private static BlockEntityRenderer<BlockEntity, BlockEntityRenderState> rendererOf(BlockEntity entity) {
        BlockEntityRenderDispatcher dispatcher = Minecraft.getInstance().getBlockEntityRenderDispatcher();
        return dispatcher.getRenderer(entity);
    }

    /**
     * A block entity as the level would show it at full light and at instant 0: its render state read
     * once by the game's renderer ({@code extractRenderState}), full-bright, a banner's wave at phase 0
     * (the game derives it from the position and the game time, which runs even when the daylight
     * cycle is stopped), then submitted through the game's block entity dispatcher.
     */
    static final class BlockEntityView {
        private final BlockEntityRenderState state;
        private final CameraRenderState camera = new CameraRenderState();

        private BlockEntityView(BlockEntityRenderState state) {
            this.state = state;
        }

        /** The view of {@code entity} (in the studio world at {@code entity}'s position), or null. */
        static BlockEntityView of(BlockEntity entity) {
            BlockEntityRenderer<BlockEntity, BlockEntityRenderState> renderer = rendererOf(entity);
            if (renderer == null) {
                return null;
            }
            BlockEntityRenderState state = renderer.createRenderState();
            renderer.extractRenderState(entity, state, 0.0F, Vec3.atCenterOf(entity.getBlockPos()), null);
            state.lightCoords = GameFacts.FULL_BRIGHT;
            if (state instanceof BannerRenderState banner) {
                banner.phase = 0.0F;
            }
            return new BlockEntityView(state);
        }

        void draw(PoseStack pose) {
            Minecraft.getInstance().getBlockEntityRenderDispatcher().submit(state, pose, storage(), camera);
        }
    }

    /**
     * An entity as the game's GUI entity renderer draws it: its render state read once
     * ({@code createRenderState} at partial tick 0), without anything of the world around it
     * ({@link EntityScene#neutral}, then no shadow, no outline, full-bright, no leash; a painting's
     * light per block, read from the studio world, full too), submitted with the camera orientation
     * given to billboards.
     */
    static final class EntityView {
        private final EntityRenderDispatcher dispatcher;
        private final EntityRenderState state;
        private final CameraRenderState camera = new CameraRenderState();

        EntityView(Entity entity, Quaternionf cameraOrientation) {
            this.dispatcher = Minecraft.getInstance().getEntityRenderDispatcher();
            EntityRenderer<? super Entity, ?> renderer = dispatcher.getRenderer(entity);
            this.state = renderer.createRenderState(entity, 0.0F);
            state.shadowPieces.clear();
            state.shadowRadius = 0.0F;
            state.outlineColor = EntityRenderState.NO_OUTLINE;
            state.lightCoords = GameFacts.FULL_BRIGHT;
            if (state instanceof PaintingRenderState painting && painting.lightCoordsPerBlock != null) {
                Arrays.fill(painting.lightCoordsPerBlock, GameFacts.FULL_BRIGHT);
            }
            state.leashStates = null;
            EntityScene.neutral(state);
            this.camera.orientation = cameraOrientation;
        }

        void draw(PoseStack pose) {
            dispatcher.submit(state, camera, 0.0, 0.0, 0.0, pose, storage());
        }
    }
}
