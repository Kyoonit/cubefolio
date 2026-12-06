package io.github.kyoonit.mas.adapter.fabric121.render;

import com.mojang.blaze3d.vertex.PoseStack;
import java.util.Arrays;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.ItemBlockRenderTypes;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.block.ModelBlockRenderer;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderDispatcher;
import net.minecraft.client.renderer.blockentity.BlockEntityRenderer;
import net.minecraft.client.renderer.entity.EntityRenderDispatcher;
import net.minecraft.client.renderer.entity.EntityRenderer;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.entity.state.PaintingRenderState;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.Vec3;
import org.joml.Quaternionf;

/**
 * How the scenes reach the game's renderers in 1.21.5 to 1.21.8: drawn straight into the game's
 * buffer source, then its batches ended, as these versions draw their GUI item atlas (1.21.6 to
 * 1.21.8), their picture-in-picture entities and their inventory items. 1.21.9 and later submit
 * render states to the feature dispatcher instead (the other {@code Draw}, layer-submit); the same
 * scene gives the same calls to the same models.
 */
public final class Draw {
    /**
     * True while a scene draws: the agent's own drawing, never the game's frame (BannerTimeMixin,
     * LevelLightMixin).
     */
    private static boolean drawing;

    private Draw() {
    }

    /** Whether the studio is drawing a scene (render thread). */
    public static boolean drawing() {
        return drawing;
    }

    /** Runs {@code scene}'s drawing, then ends the open batches, even when the scene failed. */
    static void run(Runnable scene) {
        drawing = true;
        try {
            scene.run();
        } finally {
            drawing = false;
            // Into the studio's targets: what a failed scene left is drawn there and thrown away.
            buffers().endBatch();
        }
    }

    /** After a failure: nothing is left, {@link #run} ended the batches. */
    static void discard() {
    }

    private static MultiBufferSource.BufferSource buffers() {
        return Minecraft.getInstance().renderBuffers().bufferSource();
    }

    /** An item as the game's GUI item atlas draws a slot, full-bright. */
    static void item(ItemStackRenderState state, PoseStack pose) {
        state.render(pose, buffers(), GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY);
    }

    /**
     * A block model as the game's single block path draws it ({@code BlockRenderDispatcher#renderSingleBlock}:
     * the state's block model, the state's render layer, the default tint of its block colour),
     * full-bright. The special block model that path adds is not drawn: the block entity view draws
     * those blocks, as in 1.21.9 and later.
     */
    static void blockModel(BlockState state, PoseStack pose) {
        Minecraft mc = Minecraft.getInstance();
        int tint = mc.getBlockColors().getColor(state, null, null, 0);
        ModelBlockRenderer.renderModel(pose.last(), buffers().getBuffer(ItemBlockRenderTypes.getRenderType(state)),
                mc.getBlockRenderer().getBlockModel(state), (tint >> 16 & 0xFF) / 255.0F, (tint >> 8 & 0xFF) / 255.0F,
                (tint & 0xFF) / 255.0F, GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY);
    }

    /** The game's renderer for {@code entity}, or null when the game draws none for it. */
    static Object blockEntityRenderer(BlockEntity entity) {
        return rendererOf(entity);
    }

    private static BlockEntityRenderer<BlockEntity> rendererOf(BlockEntity entity) {
        BlockEntityRenderDispatcher dispatcher = Minecraft.getInstance().getBlockEntityRenderDispatcher();
        return dispatcher.getRenderer(entity);
    }

    /**
     * A block entity as the level would show it at full light and at instant 0: drawn by the game's
     * renderer at partial tick 0, full-bright, with the camera at its centre (as the extraction of
     * 1.21.9 and later is given); a banner's wave at phase 0 ({@code BannerTimeMixin}: these versions
     * read the game time while drawing).
     */
    static final class BlockEntityView {
        private final BlockEntity entity;
        private final BlockEntityRenderer<BlockEntity> renderer;

        private BlockEntityView(BlockEntity entity, BlockEntityRenderer<BlockEntity> renderer) {
            this.entity = entity;
            this.renderer = renderer;
        }

        /** The view of {@code entity} (in the studio world at {@code entity}'s position), or null. */
        static BlockEntityView of(BlockEntity entity) {
            BlockEntityRenderer<BlockEntity> renderer = rendererOf(entity);
            return renderer == null ? null : new BlockEntityView(entity, renderer);
        }

        void draw(PoseStack pose) {
            renderer.render(entity, 0.0F, pose, buffers(), GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY,
                    Vec3.atCenterOf(entity.getBlockPos()));
        }
    }

    /**
     * An entity as the game's GUI entity renderer draws it: its render state read once
     * ({@code createRenderState} at partial tick 0), without anything of the world around it
     * ({@link EntityScene#neutral}, no leash: {@link GameCalls#dropLeash}; a painting's light per block,
     * read from the studio world, full), drawn full-bright with the camera orientation given to
     * billboards and without shadow ({@code GuiEntityRenderer#renderToTexture}).
     */
    static final class EntityView {
        private final EntityRenderDispatcher dispatcher;
        private final EntityRenderState state;
        private final Quaternionf cameraOrientation;

        EntityView(Entity entity, Quaternionf cameraOrientation) {
            this.dispatcher = Minecraft.getInstance().getEntityRenderDispatcher();
            EntityRenderer<? super Entity, ?> renderer = dispatcher.getRenderer(entity);
            this.state = renderer.createRenderState(entity, 0.0F);
            GameCalls.dropLeash(state);
            if (state instanceof PaintingRenderState painting && painting.lightCoords != null) {
                Arrays.fill(painting.lightCoords, GameFacts.FULL_BRIGHT);
            }
            EntityScene.neutral(state);
            this.cameraOrientation = cameraOrientation;
        }

        void draw(PoseStack pose) {
            dispatcher.overrideCameraOrientation(cameraOrientation);
            dispatcher.setRenderShadow(false);
            try {
                dispatcher.render(state, 0.0, 0.0, 0.0, pose, buffers(), GameFacts.FULL_BRIGHT);
            } finally {
                dispatcher.setRenderShadow(true);
            }
        }
    }
}
