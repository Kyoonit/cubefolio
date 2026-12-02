package io.github.kyoonit.mas.fabric26.render;

import com.mojang.blaze3d.GpuFormat;
import com.mojang.blaze3d.buffers.GpuBuffer;
import com.mojang.blaze3d.buffers.GpuBufferSlice;
import com.mojang.blaze3d.systems.GpuDevice;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.textures.GpuTexture;
import com.mojang.blaze3d.textures.GpuTextureView;
import java.nio.ByteBuffer;
import net.minecraft.client.renderer.SubmitNodeStorage;
import net.minecraft.client.renderer.feature.FeatureRenderDispatcher;
import org.joml.Vector4fc;

/**
 * Every use of the GPU abstraction's types, as Minecraft 26.2 has them: the same classes and calls
 * as 26.3, in the packages {@code com.mojang.blaze3d.*} (26.3 moved them to
 * {@code com.mojang.renderpearl.api}), and a texture copy that takes its completion callback. Unlike
 * 26.3, features are not drawn into a render pass the caller opens: the game's draws open their own,
 * on the output overrides of {@code RenderSystem} (wave 05, lot A1: classes compared with
 * {@code javap} and the decompiled sources of both versions).
 */
final class GpuCalls {
    private GpuCalls() {
    }

    /** Largest side of an RGBA8 texture the device accepts. */
    static int maxColorTextureSize() {
        return RenderSystem.getDevice().getDeviceInfo().limits().maxTextureSizeForFormat(GpuFormat.RGBA8_UNORM);
    }

    /** An RGBA8 colour target, a depth target of {@code size²} pixels and the buffer the colour is copied into. */
    static final class Targets {
        private final GpuTexture color;
        private final GpuTextureView colorView;
        private final GpuTexture depth;
        private final GpuTextureView depthView;
        private final GpuBuffer buffer;

        Targets(int size) {
            GpuDevice device = RenderSystem.getDevice();
            this.color = device.createTexture(() -> "mas render color", GpuTexture.USAGE_COPY_DST
                    | GpuTexture.USAGE_COPY_SRC | GpuTexture.USAGE_TEXTURE_BINDING | GpuTexture.USAGE_RENDER_ATTACHMENT,
                    GpuFormat.RGBA8_UNORM, size, size, 1, 1);
            this.colorView = device.createTextureView(color);
            this.depth = device.createTexture(() -> "mas render depth",
                    GpuTexture.USAGE_COPY_DST | GpuTexture.USAGE_RENDER_ATTACHMENT, GpuFormat.D32_FLOAT, size, size, 1, 1);
            this.depthView = device.createTextureView(depth);
            this.buffer = device.createBuffer(() -> "mas render readback",
                    GpuBuffer.USAGE_MAP_READ | GpuBuffer.USAGE_COPY_DST, 4L * size * size);
        }

        /** Clears the colour to {@code background} and the depth to 0. */
        void clear(Vector4fc background) {
            RenderSystem.getDevice().createCommandEncoder().clearColorAndDepthTextures(color, background, depth, 0.0);
        }

        /**
         * Draws what {@code storage} holds on both targets, as the game's GUI item atlas does in 26.2: the
         * output overrides of {@code RenderSystem} name the targets while the dispatcher runs every feature
         * phase; each draw opens its own render pass on them and binds the default uniforms itself.
         */
        void drawFeatures(FeatureRenderDispatcher dispatcher, SubmitNodeStorage storage) {
            GpuTextureView colorBefore = RenderSystem.outputColorTextureOverride;
            GpuTextureView depthBefore = RenderSystem.outputDepthTextureOverride;
            RenderSystem.outputColorTextureOverride = colorView;
            RenderSystem.outputDepthTextureOverride = depthView;
            try {
                dispatcher.renderAllFeatures(storage);
            } finally {
                RenderSystem.outputColorTextureOverride = colorBefore;
                RenderSystem.outputDepthTextureOverride = depthBefore;
            }
        }

        /** Copies the colour into the buffer; {@code done} runs on the render thread once it is readable. */
        void readback(Runnable done) {
            RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(color, buffer, 0L, done, 0);
        }

        /** Reads the copied pixels into {@code into}, top row first. */
        void read(int size, byte[] into) {
            int row = size * 4;
            try (GpuBufferSlice.MappedView view = buffer.map(true, false)) {
                ByteBuffer data = view.data();
                // The copy has the bottom row first (wave 01: same order on OpenGL and Vulkan).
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
}
