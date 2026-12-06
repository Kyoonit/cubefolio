package io.github.kyoonit.mas.adapter.fabric121.render;

import com.mojang.blaze3d.ProjectionType;
import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.buffers.GpuBufferSlice;
import com.mojang.blaze3d.buffers.Std140Builder;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.GpuDevice;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.textures.GpuTexture;
import com.mojang.blaze3d.textures.GpuTextureView;
import com.mojang.blaze3d.textures.TextureFormat;
import java.nio.ByteBuffer;
import net.minecraft.client.Camera;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.TextureFilteringMethod;
import net.minecraft.client.renderer.GlobalSettingsUniform;
import net.minecraft.client.renderer.fog.FogRenderer;
import org.joml.Matrix4f;
import org.joml.Matrix4fStack;
import org.lwjgl.system.MemoryStack;

/**
 * The GPU calls of {@link GpuCanvas} in Minecraft 1.21.11: buffer sizes and offsets are {@code long},
 * the global shader settings take the camera and the texture filtering.
 */
final class GpuCalls {
    private GpuCalls() {
    }

    static int maxTextureSize() {
        return RenderSystem.getDevice().getMaxTextureSize();
    }

    /** One colour target, its depth target and the buffer it is copied into. */
    static final class Targets {
        private final int size;
        private final GpuTexture color;
        private final GpuTextureView colorView;
        private final GpuTexture depth;
        private final GpuTextureView depthView;
        private final GpuBuffer buffer;

        Targets(int size) {
            this.size = size;
            GpuDevice device = RenderSystem.getDevice();
            this.color = device.createTexture(() -> "mas render color", GpuTexture.USAGE_COPY_DST
                    | GpuTexture.USAGE_COPY_SRC | GpuTexture.USAGE_TEXTURE_BINDING | GpuTexture.USAGE_RENDER_ATTACHMENT,
                    TextureFormat.RGBA8, size, size, 1, 1);
            this.colorView = device.createTextureView(color);
            this.depth = device.createTexture(() -> "mas render depth",
                    GpuTexture.USAGE_COPY_DST | GpuTexture.USAGE_RENDER_ATTACHMENT, TextureFormat.DEPTH32, size, size, 1, 1);
            this.depthView = device.createTextureView(depth);
            this.buffer = device.createBuffer(() -> "mas render readback",
                    GpuBuffer.USAGE_MAP_READ | GpuBuffer.USAGE_COPY_DST, 4L * size * size);
        }

        void clear(int argb) {
            RenderSystem.getDevice().createCommandEncoder().clearColorAndDepthTextures(color, argb, depth, 1.0);
        }

        /** Starts the copy of the colour target into the buffer; {@code done} runs once it is complete. */
        void copy(Runnable done) {
            RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(color, buffer, 0L, done, 0);
        }

        /** Reads the copied pixels into {@code into}, top row first. */
        void read(byte[] into) {
            int row = size * 4;
            try (GpuBuffer.MappedView view = RenderSystem.getDevice().createCommandEncoder().mapBuffer(buffer, true,
                    false)) {
                ByteBuffer data = view.data();
                // The copy has the bottom row first (as the game's own Screenshot reads it).
                for (int y = 0; y < size; y++) {
                    data.get((size - 1 - y) * row, into, y * row, row);
                }
            }
        }

        void close() {
            buffer.close();
            colorView.close();
            color.close();
            depthView.close();
            depth.close();
        }
    }

    /**
     * The studio's GPU state, kept apart from the game's: the projection of the GUI item atlas, the
     * global shader settings (screen size of the canvas, game time 0: the end portal and end gateway
     * starfields are drawn at instant 0, as the animated textures are frozen at their first image; a
     * camera at the origin, no menu blur) and a fog-less buffer.
     */
    static final class Studio {
        private final GpuBuffer projection = RenderSystem.getDevice().createBuffer(() -> "mas render projection",
                GpuBuffer.USAGE_UNIFORM | GpuBuffer.USAGE_COPY_DST, RenderSystem.PROJECTION_MATRIX_UBO_SIZE);
        private final GlobalSettingsUniform globals = new GlobalSettingsUniform();
        /** Only for its fog-less buffer: the studio's passes are never fogged. */
        private final FogRenderer fog = new FogRenderer();
        private final Camera origin = new Camera();

        /**
         * Runs {@code scene} with the game's output sent into {@code targets}, the item atlas projection
         * of a {@code canvas²} canvas with a depth range of ±{@code depthRange}, and the {@code light}
         * lighting; the game's own settings are put back afterwards.
         */
        void draw(Targets targets, int canvas, float depthRange, StudioLight light, Runnable scene) {
            Minecraft mc = Minecraft.getInstance();
            Matrix4fStack modelView = RenderSystem.getModelViewStack();
            GpuBuffer gameGlobals = RenderSystem.getGlobalSettingsUniform();
            GpuBufferSlice gameFog = RenderSystem.getShaderFog();
            try {
                writeProjection(canvas, depthRange);
                RenderSystem.setProjectionMatrix(projection.slice(0L, RenderSystem.PROJECTION_MATRIX_UBO_SIZE),
                        ProjectionType.ORTHOGRAPHIC);
                globals.update(canvas, canvas, mc.options.glintStrength().get(), 0L, DeltaTracker.ZERO, 0, origin,
                        mc.options.textureFiltering().get() == TextureFilteringMethod.RGSS);
                RenderSystem.setShaderFog(fog.getBuffer(FogRenderer.FogMode.NONE));
                mc.gameRenderer.getLighting().setupFor(entry(light));
                RenderSystem.outputColorTextureOverride = targets.colorView;
                RenderSystem.outputDepthTextureOverride = targets.depthView;
                modelView.pushMatrix().identity();
                try {
                    scene.run();
                } finally {
                    modelView.popMatrix();
                    RenderSystem.outputColorTextureOverride = null;
                    RenderSystem.outputDepthTextureOverride = null;
                }
            } finally {
                RenderSystem.setGlobalSettingsUniform(gameGlobals);
                if (gameFog != null) {
                    RenderSystem.setShaderFog(gameFog);
                }
            }
        }

        /** {@code CachedOrthoProjectionMatrixBuffer} of the item atlas, with a depth range of ±{@code depthRange}. */
        private void writeProjection(int canvas, float depthRange) {
            Matrix4f matrix = new Matrix4f().setOrtho(0.0F, canvas, canvas, 0.0F, -depthRange, depthRange);
            try (MemoryStack stack = MemoryStack.stackPush()) {
                ByteBuffer data = Std140Builder.onStack(stack, RenderSystem.PROJECTION_MATRIX_UBO_SIZE).putMat4f(matrix)
                        .get();
                RenderSystem.getDevice().createCommandEncoder().writeToBuffer(projection.slice(), data);
            }
        }

        private static Lighting.Entry entry(StudioLight light) {
            return switch (light) {
                case ITEMS_FLAT -> Lighting.Entry.ITEMS_FLAT;
                case ITEMS_3D -> Lighting.Entry.ITEMS_3D;
                case ENTITY_IN_UI -> Lighting.Entry.ENTITY_IN_UI;
            };
        }
    }
}
