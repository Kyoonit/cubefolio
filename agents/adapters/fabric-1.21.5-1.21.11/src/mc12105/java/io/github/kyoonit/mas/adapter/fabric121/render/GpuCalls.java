package io.github.kyoonit.mas.adapter.fabric121.render;

import com.mojang.blaze3d.ProjectionType;
import com.mojang.blaze3d.buffers.BufferType;
import com.mojang.blaze3d.buffers.BufferUsage;
import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.pipeline.TextureTarget;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import java.nio.ByteBuffer;
import net.minecraft.client.renderer.FogParameters;
import org.joml.Matrix4f;
import org.joml.Matrix4fStack;

/**
 * The GPU calls of {@link GpuCanvas} in Minecraft 1.21.5, the first version of the GPU abstraction:
 * no output override yet, the game's render types draw into the main render target
 * ({@code Minecraft#getMainRenderTarget}), which {@code MainTargetMixin} replaces by the studio's
 * target while a scene draws; the shader settings are set on {@code RenderSystem} one by one
 * (projection matrix, fog parameters, game time, lights), the readback is a pixel-pack buffer read
 * once the game ran the copy's completion (as its {@code Screenshot}).
 */
public final class GpuCalls {
    /** The target the game's drawing goes to while the studio draws, or null (render thread). */
    private static RenderTarget drawingInto;

    private GpuCalls() {
    }

    /** {@code MainTargetMixin}: the studio's target while a scene draws, null otherwise. */
    public static RenderTarget mainTargetOverride() {
        return drawingInto;
    }

    static int maxTextureSize() {
        return RenderSystem.getDevice().getMaxTextureSize();
    }

    /** One colour target and its depth target (a {@code TextureTarget}), and the buffer it is copied into. */
    static final class Targets {
        private final int size;
        private final TextureTarget target;
        private final GpuBuffer buffer;

        Targets(int size) {
            this.size = size;
            this.target = new TextureTarget("mas render", size, size, true);
            this.buffer = RenderSystem.getDevice().createBuffer(() -> "mas render readback", BufferType.PIXEL_PACK,
                    BufferUsage.STATIC_READ, 4 * size * size);
        }

        void clear(int argb) {
            RenderSystem.getDevice().createCommandEncoder().clearColorAndDepthTextures(target.getColorTexture(), argb,
                    target.getDepthTexture(), 1.0);
        }

        /** Starts the copy of the colour target into the buffer; {@code done} runs once it is complete. */
        void copy(Runnable done) {
            RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(target.getColorTexture(), buffer, 0,
                    done, 0);
        }

        /** Reads the copied pixels into {@code into}, top row first. */
        void read(byte[] into) {
            int row = size * 4;
            try (GpuBuffer.ReadView view = RenderSystem.getDevice().createCommandEncoder().readBuffer(buffer)) {
                ByteBuffer data = view.data();
                // The copy has the bottom row first (as the game's own Screenshot reads it).
                for (int y = 0; y < size; y++) {
                    data.get((size - 1 - y) * row, into, y * row, row);
                }
            }
        }

        void close() {
            buffer.close();
            target.destroyBuffers();
        }
    }

    /**
     * The studio's shader settings, set on {@code RenderSystem} for the time of a scene and put back
     * afterwards: the projection of a GUI item atlas (as 1.21.6 and later), no fog, game time 0 (the
     * end portal and end gateway starfields are drawn at instant 0, as the animated textures are
     * frozen at their first image).
     */
    static final class Studio {
        /**
         * Runs {@code scene} with the game's drawing sent into {@code targets}, the item atlas
         * projection of a {@code canvas²} canvas with a depth range of ±{@code depthRange}, and the
         * {@code light} lighting; the game's own settings are put back afterwards.
         */
        void draw(Targets targets, int canvas, float depthRange, StudioLight light, Runnable scene) {
            Matrix4fStack modelView = RenderSystem.getModelViewStack();
            FogParameters gameFog = RenderSystem.getShaderFog();
            float gameTime = RenderSystem.getShaderGameTime();
            RenderSystem.backupProjectionMatrix();
            try {
                RenderSystem.setProjectionMatrix(new Matrix4f().setOrtho(0.0F, canvas, canvas, 0.0F, -depthRange,
                        depthRange), ProjectionType.ORTHOGRAPHIC);
                RenderSystem.setShaderFog(FogParameters.NO_FOG);
                RenderSystem.setShaderGameTime(0L, 0.0F);
                switch (light) {
                    case ITEMS_FLAT -> Lighting.setupForFlatItems();
                    case ITEMS_3D -> Lighting.setupFor3DItems();
                    case ENTITY_IN_UI -> Lighting.setupForEntityInInventory();
                }
                drawingInto = targets.target;
                modelView.pushMatrix().identity();
                try {
                    scene.run();
                } finally {
                    modelView.popMatrix();
                    drawingInto = null;
                }
            } finally {
                RenderSystem.restoreProjectionMatrix();
                RenderSystem.setShaderFog(gameFog);
                // The game sets it again at its next level frame; until then, the value it had.
                RenderSystem.setShaderGameTime(0L, gameTime * 24000.0F);
            }
        }
    }
}
