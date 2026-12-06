package io.github.kyoonit.mas.adapter.fabric116.render;

import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.platform.GlStateManager;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import io.github.kyoonit.mas.adapter.fabric116.GameCalls;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.FogRenderer;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.texture.TextureAtlas;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL30;
import org.lwjgl.system.MemoryUtil;

/**
 * Off-screen drawing and readback for Minecraft 1.15 to 1.16.5, which still drives OpenGL's
 * fixed-function matrices: the game's own framebuffer class ({@link RenderTarget}: RGBA8 colour
 * texture, depth texture), cleared to an opaque black or white, the scene drawn through the game's
 * buffer source as its GUI draws a slot (orthographic projection, identity model view, no fog, the
 * state {@code ItemRenderer.renderGuiItem} sets), then a synchronous {@code glReadPixels}: a pass is
 * complete when {@link #draw} returns. Same scheme as the 1.20 agent, with the matrix calls of
 * {@link RenderSystem}. Render thread only.
 *
 * <p>Memory stays stable: one target per canvas size for the last {@value #KEPT_SIZES} sizes used,
 * and the native pixel buffers of finished passes are reused (at most two per size), freed beyond.
 */
// 1.16.5 marks its fixed-function calls (matrix stack, alpha test, rescaled normals) deprecated;
// they are what the game itself draws with in this version.
@SuppressWarnings("deprecation")
final class GlCanvas {
    /** What a pass draws. */
    interface Scene {
        /** Sets the game's lighting for this scene (the projection and model view are already set). */
        void light();

        /** True when the enchantment glint must not be drawn ({@code glint: off}). */
        boolean glintOff();

        /**
         * Builds the scene into {@code buffers}, for a canvas of {@code canvas} pixels (GUI
         * coordinates: x right, y down, origin at the top left corner), at {@code placement}. The
         * canvas draws the buffers afterwards.
         */
        void draw(PoseStack pose, MultiBufferSource.BufferSource buffers, int canvas, Placement placement);
    }

    private static final int KEPT_SIZES = 2;
    private static final int KEPT_BUFFERS = 2;

    /** Targets by size, least recently used first. */
    private final LinkedHashMap<Integer, RenderTarget> targets = new LinkedHashMap<>(4, 0.75F, true);
    /** Free native pixel buffers by size, least recently used first. */
    private final LinkedHashMap<Integer, Deque<ByteBuffer>> freeBuffers = new LinkedHashMap<>(4, 0.75F, true);

    /**
     * The largest square the device can draw into and read back: texture size (colour and depth are
     * textures here), renderbuffer size and viewport.
     */
    static int deviceLimit() {
        int texture = GL11.glGetInteger(GL11.GL_MAX_TEXTURE_SIZE);
        int renderbuffer = GL11.glGetInteger(GL30.GL_MAX_RENDERBUFFER_SIZE);
        int viewport = GL11.glGetInteger(GL11.GL_MAX_VIEWPORT_DIMS);
        GL11.glGetError();
        int limit = texture;
        if (renderbuffer > 0) {
            limit = Math.min(limit, renderbuffer);
        }
        if (viewport > 0) {
            limit = Math.min(limit, viewport);
        }
        return Math.max(1, limit);
    }

    /**
     * One pass: clear to the opaque background, draw, read back. The enchantment glint and the end
     * portal are drawn at instant 0 (mixins on their clock, active while {@link AgentHooks#studioDrawing()}).
     */
    RenderPass draw(Scene scene, Placement placement, int canvas, RenderBackend.Background background)
            throws RenderFailure {
        if (!RenderSystem.isOnRenderThread()) {
            throw new RenderFailure("game_error", "draw called outside the render thread");
        }
        Minecraft mc = Minecraft.getInstance();
        MultiBufferSource.BufferSource buffers = mc.renderBuffers().bufferSource();
        // Anything the game left in its buffers belongs to its own frame: drawn where it was meant.
        buffers.endBatch();
        drainErrors();
        RenderTarget target = target(canvas);
        float level = background == RenderBackend.Background.WHITE ? 1.0F : 0.0F;
        boolean projectionPushed = false;
        boolean modelViewPushed = false;
        boolean drawn = false;
        ByteBuffer pixels = null;
        try {
            RenderSystem.depthMask(true);
            target.setClearColor(level, level, level, 1.0F);
            target.clear(Minecraft.ON_OSX);
            target.bindWrite(true);
            // The projection of the game's GUI (GameRenderer.render: ortho 0..w, h..0), with a depth
            // range wide enough for canvases and framings far larger than a slot.
            double depthRange = Math.max(1000.0, canvas * 4.0 * Math.max(1.0, placement.unit));
            RenderSystem.matrixMode(GL11.GL_PROJECTION);
            RenderSystem.pushMatrix();
            projectionPushed = true;
            RenderSystem.loadIdentity();
            RenderSystem.ortho(0.0, canvas, canvas, 0.0, -depthRange, depthRange);
            RenderSystem.matrixMode(GL11.GL_MODELVIEW);
            RenderSystem.pushMatrix();
            modelViewPushed = true;
            RenderSystem.loadIdentity();
            FogRenderer.setupNoFog();
            // The state ItemRenderer.renderGuiItem sets around a slot; each render type sets the rest.
            mc.getTextureManager().bind(TextureAtlas.LOCATION_BLOCKS);
            mc.getTextureManager().getTexture(TextureAtlas.LOCATION_BLOCKS).setFilter(false, false);
            RenderSystem.enableTexture();
            RenderSystem.enableRescaleNormal();
            RenderSystem.enableAlphaTest();
            RenderSystem.defaultAlphaFunc();
            RenderSystem.enableBlend();
            RenderSystem.blendFunc(GlStateManager.SourceFactor.SRC_ALPHA, GlStateManager.DestFactor.ONE_MINUS_SRC_ALPHA);
            RenderSystem.color4f(1.0F, 1.0F, 1.0F, 1.0F);
            RenderSystem.enableDepthTest();
            GameCalls.defaultCull();
            scene.light();
            AgentHooks.drawing(true, scene.glintOff());
            scene.draw(new PoseStack(), buffers, canvas, placement);
            buffers.endBatch();
            drawn = true;
            int error = GL11.glGetError();
            if (error != GL11.GL_NO_ERROR) {
                throw new RenderFailure("game_error", "OpenGL error 0x" + Integer.toHexString(error) + " while drawing");
            }
            pixels = takeBuffer(canvas);
            // bindWrite bound the target's framebuffer for reading too (GL_FRAMEBUFFER).
            GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 1);
            GL11.glReadPixels(0, 0, canvas, canvas, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
            error = GL11.glGetError();
            if (error != GL11.GL_NO_ERROR) {
                throw new RenderFailure("game_error", "OpenGL error 0x" + Integer.toHexString(error)
                        + " while reading the pixels back");
            }
            Pass pass = new Pass(canvas, pixels);
            pixels = null;
            return pass;
        } catch (RenderFailure failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "the game failed to draw the scene: " + failure, failure);
        } finally {
            if (!drawn) {
                // Vertices left by a failed draw go to this pass's target, never to the game's frame.
                try {
                    buffers.endBatch();
                } catch (RuntimeException ignored) {
                    // The buffers are reset by the next frame of the game.
                }
            }
            AgentHooks.drawing(false, false);
            if (modelViewPushed) {
                RenderSystem.matrixMode(GL11.GL_MODELVIEW);
                RenderSystem.popMatrix();
            }
            if (projectionPushed) {
                RenderSystem.matrixMode(GL11.GL_PROJECTION);
                RenderSystem.popMatrix();
                RenderSystem.matrixMode(GL11.GL_MODELVIEW);
            }
            RenderSystem.disableAlphaTest();
            RenderSystem.disableRescaleNormal();
            Lighting.setupFor3DItems();
            if (pixels != null) {
                giveBack(canvas, pixels);
            }
            mc.getMainRenderTarget().bindWrite(true);
        }
    }

    private RenderTarget target(int size) throws RenderFailure {
        Integer key = size;
        RenderTarget target = targets.get(key);
        if (target != null) {
            return target;
        }
        while (targets.size() >= KEPT_SIZES) {
            Integer oldest = targets.keySet().iterator().next();
            targets.remove(oldest).destroyBuffers();
        }
        try {
            target = new RenderTarget(size, size, true, Minecraft.ON_OSX);
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "cannot create a " + size + "x" + size + " render target: "
                    + failure, failure);
        } finally {
            // Creating a target leaves no framebuffer bound: the game's own is bound back.
            Minecraft.getInstance().getMainRenderTarget().bindWrite(true);
        }
        target.setFilterMode(GL11.GL_NEAREST);
        targets.put(key, target);
        return target;
    }

    private ByteBuffer takeBuffer(int size) {
        Deque<ByteBuffer> free = freeBuffers.get(size);
        ByteBuffer buffer = free == null ? null : free.poll();
        if (buffer == null) {
            buffer = MemoryUtil.memAlloc(size * size * 4);
        }
        buffer.clear();
        return buffer;
    }

    private void giveBack(int size, ByteBuffer buffer) {
        Integer key = size;
        Deque<ByteBuffer> free = freeBuffers.get(key);
        if (free == null) {
            // Forget the buffers of the sizes used least recently.
            Iterator<Map.Entry<Integer, Deque<ByteBuffer>>> oldest = freeBuffers.entrySet().iterator();
            while (freeBuffers.size() >= KEPT_SIZES && oldest.hasNext()) {
                for (ByteBuffer dropped : oldest.next().getValue()) {
                    MemoryUtil.memFree(dropped);
                }
                oldest.remove();
            }
            free = new ArrayDeque<>(KEPT_BUFFERS);
            freeBuffers.put(key, free);
        }
        if (free.size() < KEPT_BUFFERS) {
            free.push(buffer);
        } else {
            MemoryUtil.memFree(buffer);
        }
    }

    private static void drainErrors() {
        for (int i = 0; i < 16 && GL11.glGetError() != GL11.GL_NO_ERROR; i++) {
            // Errors left by the game's own frame are not this pass's.
        }
    }

    /** A finished pass: its pixels wait in a native buffer, bottom row first as OpenGL wrote them. */
    private final class Pass implements RenderPass {
        private final int canvas;
        private ByteBuffer pixels;

        Pass(int canvas, ByteBuffer pixels) {
            this.canvas = canvas;
            this.pixels = pixels;
        }

        @Override
        public boolean poll(byte[] into) throws RenderFailure {
            ByteBuffer source = pixels;
            if (source == null) {
                throw new RenderFailure("game_error", "this pass was already read or closed");
            }
            int row = canvas * 4;
            if (into.length < row * canvas) {
                throw new RenderFailure("game_error", "pixel buffer of " + into.length + " bytes for a "
                        + canvas + "x" + canvas + " pass");
            }
            // OpenGL's first row is the bottom one; the protocol wants the top row first.
            for (int y = 0; y < canvas; y++) {
                source.position((canvas - 1 - y) * row);
                source.get(into, y * row, row);
            }
            release();
            return true;
        }

        @Override
        public void close() {
            release();
        }

        private void release() {
            ByteBuffer buffer = pixels;
            pixels = null;
            if (buffer != null) {
                giveBack(canvas, buffer);
            }
        }
    }
}
