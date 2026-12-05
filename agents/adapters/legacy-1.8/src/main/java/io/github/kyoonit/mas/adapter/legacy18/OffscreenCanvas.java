package io.github.kyoonit.mas.adapter.legacy18;

import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.pipeline.RenderTarget;
import net.minecraft.client.render.platform.GLX;
import net.minecraft.client.render.platform.GlStateManager;
import net.minecraft.client.render.platform.Lighting;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * Off-screen drawing and read-back, as proven in wave 01: the game's own
 * framebuffer class ({@link RenderTarget}: RGBA8 colour texture, depth renderbuffer), state changes
 * through {@link GlStateManager} so that its cache stays true, the GUI projection of the game with a
 * depth range wide enough for large canvases. Minecraft 1.8 is fixed-function OpenGL on LWJGL 2: the
 * read-back is a synchronous {@code glReadPixels}, so a pass is complete when {@link #draw} returns
 * and its {@link RenderPass#poll} succeeds on the first call.
 *
 * <p>Pooling keeps memory stable: one target per canvas size for the last {@value #KEPT_SIZES}
 * sizes used, and the pixel buffers of finished passes are reused. A pass owns its buffer until it
 * is polled or closed, so two passes of one job may be in flight together.
 */
final class OffscreenCanvas {
    /** {@code GL_MAX_RENDERBUFFER_SIZE}, OpenGL 3.0 / ARB_framebuffer_object. */
    private static final int GL_MAX_RENDERBUFFER_SIZE = 0x84E8;
    /**
     * Upper bound of {@link #maxCanvas}: the largest request is 2048 px at supersampling 4, and one
     * 8192 px pass already needs 256 MiB of pixels on a 2 GiB game heap. Wave 01 measured 8192 px on
     * this family (proved in wave 01).
     */
    static final int CANVAS_CAP = 8192;
    private static final int KEPT_SIZES = 2;

    /** Draws the scene in GUI coordinates where the canvas spans [0, canvas] on both axes. */
    interface Scene {
        void draw(int canvas) throws RenderFailure;
    }

    private final int maxCanvas;
    /** Targets by size, least recently used first. */
    private final LinkedHashMap<Integer, RenderTarget> targets = new LinkedHashMap<Integer, RenderTarget>(4, 0.75F,
            true);
    /** Free pixel buffers by size, least recently used first. */
    private final LinkedHashMap<Integer, Deque<ByteBuffer>> freeBuffers = new LinkedHashMap<Integer, Deque<ByteBuffer>>(
            4, 0.75F, true);

    OffscreenCanvas() {
        int texture = GL11.glGetInteger(GL11.GL_MAX_TEXTURE_SIZE);
        int renderbuffer = GL11.glGetInteger(GL_MAX_RENDERBUFFER_SIZE);
        int viewport = GL11.glGetInteger(GL11.GL_MAX_VIEWPORT_DIMS);
        // Clear the error a driver without GL_MAX_RENDERBUFFER_SIZE may have raised.
        GL11.glGetError();
        int limit = texture;
        if (renderbuffer > 0) {
            limit = Math.min(limit, renderbuffer);
        }
        if (viewport > 0) {
            limit = Math.min(limit, viewport);
        }
        maxCanvas = Math.max(1, Math.min(limit, CANVAS_CAP));
    }

    int maxCanvas() {
        return maxCanvas;
    }

    /**
     * One pass: clear to the opaque background, draw, read back. Render thread only.
     *
     * @param depth half the depth range of the projection, in canvas units: at least the distance
     *        of the farthest point of the scene from the canvas plane
     */
    RenderPass draw(Scene scene, int canvas, RenderBackend.Background background, double depth)
            throws RenderFailure {
        if (canvas < 1 || canvas > maxCanvas) {
            throw new RenderFailure("canvas_too_large", "a " + canvas + " px canvas is outside 1.." + maxCanvas
                    + " px on this device");
        }
        Minecraft mc = Minecraft.getInstance();
        drainErrors();
        RenderTarget target = target(canvas);
        float level = background == RenderBackend.Background.WHITE ? 1.0F : 0.0F;
        ByteBuffer pixels = null;
        try {
            // glClear writes depth only where the depth mask allows it, and RenderTarget.clear does not
            // set the mask. The charge layer of 1.8.9 (CreeperChargeLayer.render) ends with
            // depthMask(isInvisible()), false for a visible creeper (1.8's layer leaves it on): without
            // this line, the pass that follows a charged creeper kept the previous pass's depth and
            // the body failed the depth test, as in 1.12.2 (D-112). GlStateManager skips the call
            // when the mask is already on, so 1.8 is unchanged.
            GlStateManager.depthMask(true);
            target.setClearColor(level, level, level, 1.0F);
            target.clear();
            target.bindWrite(true);
            drawScene(scene, canvas, depth);
            target.bindWrite(false);
            int error = GL11.glGetError();
            if (error != GL11.GL_NO_ERROR) {
                throw new RenderFailure("game_error", "OpenGL error 0x" + Integer.toHexString(error)
                        + " while drawing");
            }
            pixels = takeBuffer(canvas);
            // bindWrite(false) leaves the target's framebuffer bound for reading.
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
            throw new RenderFailure("game_error", "the game failed while drawing: " + failure, failure);
        } finally {
            if (pixels != null) {
                giveBack(canvas, pixels);
            }
            mc.getRenderTarget().bindWrite(true);
        }
    }

    /** Frees every target and buffer (session end). */
    void close() {
        for (RenderTarget target : targets.values()) {
            target.destroyBuffers();
        }
        targets.clear();
        freeBuffers.clear();
        Minecraft.getInstance().getRenderTarget().bindWrite(true);
    }

    private static void drawScene(Scene scene, int canvas, double depth) throws RenderFailure {
        // The game's GUI projection (GameRenderer.setupGuiState: ortho 0..w, h..0), with a depth range
        // wide enough for the scene once scaled up to a large canvas.
        double range = Math.max(3000.0, depth);
        GlStateManager.matrixMode(GL11.GL_PROJECTION);
        GlStateManager.pushMatrix();
        GlStateManager.loadIdentity();
        GlStateManager.ortho(0.0, canvas, canvas, 0.0, -range, range);
        GlStateManager.matrixMode(GL11.GL_MODELVIEW);
        GlStateManager.pushMatrix();
        GlStateManager.loadIdentity();
        // GUI state: depth test on, no fog, texturing on, lightmap unit off (full bright).
        GlStateManager.enableDepthTest();
        GlStateManager.depthFunc(GL11.GL_LEQUAL);
        GlStateManager.depthMask(true);
        GlStateManager.disableFog();
        GlStateManager.enableCull();
        GlStateManager.activeTexture(GLX.GL_TEXTURE1);
        GlStateManager.disableTexture();
        GlStateManager.activeTexture(GLX.GL_TEXTURE0);
        GlStateManager.enableTexture();
        GlStateManager.color4f(1.0F, 1.0F, 1.0F, 1.0F);
        try {
            scene.draw(canvas);
        } finally {
            Lighting.turnOff();
            GlStateManager.disableRescaleNormal();
            GlStateManager.disableBlend();
            GlStateManager.enableAlphaTest();
            // A renderer may leave depth writes off (the 1.8.9 charge layer does): the next pass and
            // the game's own frame get them back.
            GlStateManager.depthMask(true);
            GlStateManager.color4f(1.0F, 1.0F, 1.0F, 1.0F);
            GlStateManager.matrixMode(GL11.GL_PROJECTION);
            GlStateManager.popMatrix();
            GlStateManager.matrixMode(GL11.GL_MODELVIEW);
            GlStateManager.popMatrix();
        }
    }

    private RenderTarget target(int size) throws RenderFailure {
        Integer key = Integer.valueOf(size);
        RenderTarget target = targets.get(key);
        if (target != null) {
            return target;
        }
        if (!GLX.useFbo()) {
            throw new RenderFailure("game_error", "the game reports no framebuffer object support");
        }
        while (targets.size() >= KEPT_SIZES) {
            Integer oldest = targets.keySet().iterator().next();
            targets.remove(oldest).destroyBuffers();
        }
        // RenderTarget(width, height, useDepth) creates the colour texture and the depth buffer and
        // throws on an incomplete framebuffer.
        target = new RenderTarget(size, size, true);
        target.setFilterMode(GL11.GL_NEAREST);
        targets.put(key, target);
        return target;
    }

    private ByteBuffer takeBuffer(int size) {
        Deque<ByteBuffer> free = freeBuffers.get(Integer.valueOf(size));
        ByteBuffer buffer = free == null ? null : free.poll();
        if (buffer == null) {
            buffer = BufferUtils.createByteBuffer(size * size * 4);
        }
        buffer.clear();
        return buffer;
    }

    private void giveBack(int size, ByteBuffer buffer) {
        Integer key = Integer.valueOf(size);
        Deque<ByteBuffer> free = freeBuffers.get(key);
        if (free == null) {
            // Forget the buffers of the sizes used least recently (the collector frees them).
            while (freeBuffers.size() >= KEPT_SIZES) {
                freeBuffers.remove(freeBuffers.keySet().iterator().next());
            }
            free = new ArrayDeque<ByteBuffer>(2);
            freeBuffers.put(key, free);
        }
        if (free.size() < 2) {
            free.push(buffer);
        }
    }

    private static void drainErrors() {
        for (int i = 0; i < 16 && GL11.glGetError() != GL11.GL_NO_ERROR; i++) {
            // Errors left by the game's own frame are not this pass's.
        }
    }

    /** A finished pass: its pixels wait in a buffer, bottom row first as OpenGL wrote them. */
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
                throw new RenderFailure("game_error", "the pass was already read or closed");
            }
            int row = canvas * 4;
            if (into.length < row * canvas) {
                throw new RenderFailure("game_error", "the destination holds " + into.length + " bytes, "
                        + row * canvas + " needed");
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
