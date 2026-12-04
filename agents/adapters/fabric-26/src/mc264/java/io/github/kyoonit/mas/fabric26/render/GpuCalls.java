package io.github.kyoonit.mas.fabric26.render;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.renderpearl.api.GpuFormat;
import com.mojang.renderpearl.api.buffers.GpuBuffer;
import com.mojang.renderpearl.api.buffers.GpuBufferSlice;
import com.mojang.renderpearl.api.commands.RenderPass;
import com.mojang.renderpearl.api.device.GpuDevice;
import com.mojang.renderpearl.api.textures.GpuTexture;
import com.mojang.renderpearl.api.textures.GpuTextureView;
import java.nio.ByteBuffer;
import java.util.Optional;
import java.util.OptionalDouble;
import net.minecraft.client.renderer.RenderPassLayouts;
import net.minecraft.client.renderer.SubmitNodeStorage;
import net.minecraft.client.renderer.feature.FeatureRenderDispatcher;
import org.joml.Vector4fc;

/**
 * Every use of the GPU abstraction's types, as Minecraft 26.4 has them from its snapshot 6 (pre-releases
 * and release candidate included): package {@code com.mojang.renderpearl.api}, render passes that
 * declare a layout, and a texture copy that no longer takes a callback; the game waits for it with a
 * fenced task, as its own screenshot code does. Proven by the wave 01 prototype on 26.4-pre-2, and by
 * compiling every version of the series in wave U4.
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
         * Draws what {@code storage} holds on both targets, as the game's GUI item atlas does: one render
         * pass, the default uniforms bound, every feature phase of the frame.
         */
        void drawFeatures(FeatureRenderDispatcher dispatcher, SubmitNodeStorage storage) {
            try (FeatureRenderDispatcher.PreparedFrame frame = dispatcher.prepareFrame(storage);
                    RenderPass pass = RenderSystem.getDevice().createCommandEncoder().createRenderPass(() -> "mas render",
                        RenderPassLayouts.COLOR_DEPTH, colorView, Optional.empty(), depthView, OptionalDouble.empty())) {
                RenderSystem.bindDefaultUniforms(pass);
                FeatureRenderDispatcher.renderAllFeatures(pass, frame);
            }
        }

        /** Copies the colour into the buffer; {@code done} runs on the render thread once it is readable. */
        void readback(Runnable done) {
            RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(color, buffer, 0L, 0);
            RenderSystem.queueFencedTask(done);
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
