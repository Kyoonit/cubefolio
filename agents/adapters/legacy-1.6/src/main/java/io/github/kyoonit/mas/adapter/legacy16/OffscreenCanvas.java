package io.github.kyoonit.mas.adapter.legacy16;

import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.platform.GLX;
import net.minecraft.client.render.platform.Lighting;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;
import org.lwjgl.opengl.GL14;
import org.lwjgl.opengl.GL30;
import org.lwjgl.opengl.GLContext;

/**
 * Off-screen drawing and read-back for Minecraft 1.6. The game draws straight to the window (its
 * framebuffer class came with 1.7): this canvas makes its own framebuffer object, as the game's
 * later {@code RenderTarget} does (RGBA8 colour texture, 24-bit depth renderbuffer), with OpenGL 3.0
 * calls, and draws in the game's GUI projection with a depth range wide enough for large canvases.
 * Minecraft 1.6 is fixed-function OpenGL on LWJGL 2: the read-back is a synchronous
 * {@code glReadPixels}, so a pass is complete when {@link #draw} returns and its
 * {@link RenderPass#poll} succeeds on the first call.
 *
 * <p>Every texture binding this class makes is undone before it returns, so the game finds the state
 * it left (1.6's {@code TextureManager.bind} binds each time; the 1.5 agent needed this). After a pass
 * the window's framebuffer and the game's viewport are bound again.
 *
 * <p>Pooling keeps memory stable: one target per canvas size for the last {@value #KEPT_SIZES}
 * sizes used, and the pixel buffers of finished passes are reused.
 */
final class OffscreenCanvas {
    /** {@code GL_MAX_RENDERBUFFER_SIZE}, OpenGL 3.0. */
    private static final int GL_MAX_RENDERBUFFER_SIZE = 0x84E8;
    /** The cap of the 1.8 agent: one 8192 px pass already needs 256 MiB of pixels. */
    static final int CANVAS_CAP = 8192;
    private static final int KEPT_SIZES = 2;

    /** Draws the scene in GUI coordinates where the canvas spans [0, canvas] on both axes. */
    interface Scene {
        void draw(int canvas) throws RenderFailure;
    }

    private final int maxCanvas;
    private final boolean framebuffers;
    /** Targets by size, least recently used first. */
    private final LinkedHashMap<Integer, Target> targets = new LinkedHashMap<Integer, Target>(4, 0.75F, true);
    /** Free pixel buffers by size, least recently used first. */
    private final LinkedHashMap<Integer, Deque<ByteBuffer>> freeBuffers = new LinkedHashMap<Integer, Deque<ByteBuffer>>(
            4, 0.75F, true);

    OffscreenCanvas() {
        framebuffers = GLContext.getCapabilities().OpenGL30;
        int texture = GL11.glGetInteger(GL11.GL_MAX_TEXTURE_SIZE);
        int renderbuffer = framebuffers ? GL11.glGetInteger(GL_MAX_RENDERBUFFER_SIZE) : 0;
        int viewport = GL11.glGetInteger(GL11.GL_MAX_VIEWPORT_DIMS);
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
        Target target = target(canvas);
        float level = background == RenderBackend.Background.WHITE ? 1.0F : 0.0F;
        ByteBuffer pixels = null;
        try {
            GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, target.framebuffer);
            GL11.glViewport(0, 0, canvas, canvas);
            // Everything a clear obeys, set so that the clear covers the whole canvas.
            GL11.glDisable(GL11.GL_SCISSOR_TEST);
            GL11.glColorMask(true, true, true, true);
            GL11.glDepthMask(true);
            GL11.glClearColor(level, level, level, 1.0F);
            GL11.glClearDepth(1.0);
            GL11.glClear(GL11.GL_COLOR_BUFFER_BIT | GL11.GL_DEPTH_BUFFER_BIT);
            drawScene(scene, canvas, depth);
            int error = GL11.glGetError();
            if (error != GL11.GL_NO_ERROR) {
                throw new RenderFailure("game_error", "OpenGL error 0x" + Integer.toHexString(error)
                        + " while drawing");
            }
            pixels = takeBuffer(canvas);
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
            GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, 0);
            GL11.glViewport(0, 0, mc.width, mc.height);
        }
    }

    /** Frees every target and buffer (session end). */
    void close() {
        for (Target target : targets.values()) {
            target.destroy();
        }
        targets.clear();
        freeBuffers.clear();
        GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, 0);
    }

    private static void drawScene(Scene scene, int canvas, double depth) throws RenderFailure {
        // The game's GUI projection (GameRenderer.setupGuiState: ortho 0..w, h..0), with a depth range
        // wide enough for the scene once scaled up to a large canvas.
        double range = Math.max(3000.0, depth);
        GL11.glMatrixMode(GL11.GL_PROJECTION);
        GL11.glPushMatrix();
        GL11.glLoadIdentity();
        GL11.glOrtho(0.0, canvas, canvas, 0.0, -range, range);
        GL11.glMatrixMode(GL11.GL_MODELVIEW);
        GL11.glPushMatrix();
        GL11.glLoadIdentity();
        // GUI state: depth test on, no fog, texturing on, lightmap unit off (full bright).
        GL11.glEnable(GL11.GL_DEPTH_TEST);
        GL11.glDepthFunc(GL11.GL_LEQUAL);
        GL11.glDisable(GL11.GL_FOG);
        GL11.glEnable(GL11.GL_CULL_FACE);
        GLX.activeTexture(GLX.GL_TEXTURE1);
        GL11.glDisable(GL11.GL_TEXTURE_2D);
        GLX.activeTexture(GLX.GL_TEXTURE0);
        GL11.glEnable(GL11.GL_TEXTURE_2D);
        GL11.glColor4f(1.0F, 1.0F, 1.0F, 1.0F);
        try {
            scene.draw(canvas);
        } finally {
            Lighting.turnOff();
            GL11.glDisable(GL12.GL_RESCALE_NORMAL);
            GL11.glDisable(GL11.GL_BLEND);
            GL11.glEnable(GL11.GL_ALPHA_TEST);
            GL11.glDepthMask(true);
            GL11.glColor4f(1.0F, 1.0F, 1.0F, 1.0F);
            GL11.glMatrixMode(GL11.GL_PROJECTION);
            GL11.glPopMatrix();
            GL11.glMatrixMode(GL11.GL_MODELVIEW);
            GL11.glPopMatrix();
        }
    }

    private Target target(int size) throws RenderFailure {
        Integer key = Integer.valueOf(size);
        Target target = targets.get(key);
        if (target != null) {
            return target;
        }
        if (!framebuffers) {
            throw new RenderFailure("game_error", "the graphics driver offers no OpenGL 3.0 framebuffer objects");
        }
        while (targets.size() >= KEPT_SIZES) {
            Integer oldest = targets.keySet().iterator().next();
            targets.remove(oldest).destroy();
        }
        target = new Target(size);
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

    /** A framebuffer object of one size: RGBA8 colour texture, 24-bit depth renderbuffer. */
    private static final class Target {
        final int framebuffer;
        final int colour;
        final int depth;

        Target(int size) throws RenderFailure {
            int bound = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
            colour = GL11.glGenTextures();
            depth = GL30.glGenRenderbuffers();
            framebuffer = GL30.glGenFramebuffers();
            try {
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, colour);
                GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MIN_FILTER, GL11.GL_NEAREST);
                GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_MAG_FILTER, GL11.GL_NEAREST);
                GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_S, GL12.GL_CLAMP_TO_EDGE);
                GL11.glTexParameteri(GL11.GL_TEXTURE_2D, GL11.GL_TEXTURE_WRAP_T, GL12.GL_CLAMP_TO_EDGE);
                GL11.glTexImage2D(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA8, size, size, 0, GL11.GL_RGBA,
                        GL11.GL_UNSIGNED_BYTE, (ByteBuffer) null);
                GL30.glBindRenderbuffer(GL30.GL_RENDERBUFFER, depth);
                GL30.glRenderbufferStorage(GL30.GL_RENDERBUFFER, GL14.GL_DEPTH_COMPONENT24, size, size);
                GL30.glBindRenderbuffer(GL30.GL_RENDERBUFFER, 0);
                GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, framebuffer);
                GL30.glFramebufferTexture2D(GL30.GL_FRAMEBUFFER, GL30.GL_COLOR_ATTACHMENT0, GL11.GL_TEXTURE_2D,
                        colour, 0);
                GL30.glFramebufferRenderbuffer(GL30.GL_FRAMEBUFFER, GL30.GL_DEPTH_ATTACHMENT, GL30.GL_RENDERBUFFER,
                        depth);
                int status = GL30.glCheckFramebufferStatus(GL30.GL_FRAMEBUFFER);
                if (status != GL30.GL_FRAMEBUFFER_COMPLETE) {
                    destroy();
                    throw new RenderFailure("game_error", "a " + size + " px framebuffer is incomplete (status 0x"
                            + Integer.toHexString(status) + ")");
                }
            } finally {
                GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, 0);
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, bound);
            }
        }

        void destroy() {
            GL30.glBindFramebuffer(GL30.GL_FRAMEBUFFER, 0);
            GL30.glDeleteFramebuffers(framebuffer);
            GL30.glDeleteRenderbuffers(depth);
            GL11.glDeleteTextures(colour);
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
