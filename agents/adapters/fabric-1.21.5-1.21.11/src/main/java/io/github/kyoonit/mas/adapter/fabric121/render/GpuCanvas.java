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
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Camera;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.OptionInstance;
import net.minecraft.client.TextureFilteringMethod;
import net.minecraft.client.renderer.GlobalSettingsUniform;
import net.minecraft.client.renderer.SubmitNodeStorage;
import net.minecraft.client.renderer.feature.FeatureRenderDispatcher;
import net.minecraft.client.renderer.fog.FogRenderer;
import org.joml.Matrix4f;
import org.joml.Matrix4fStack;
import org.lwjgl.system.MemoryStack;

/**
 * Off-screen drawing and readback, only through the game's GPU abstraction (decision D-16), as
 * Minecraft 1.21.11 draws its GUI item atlas and its picture-in-picture entities: an RGBA8 colour
 * target and a depth target of {@code canvas²} pixels, cleared to an opaque black or white and set as
 * the game's output override; the scene submitted to the game's feature dispatcher, which draws it
 * through the game's render types; then a copy into a mapped buffer whose completion the game
 * signals on a later frame (a fenced task). Used on the render thread only.
 *
 * <p>Targets and buffers are kept for reuse (stable memory, wave 03 constraint), up to
 * {@value #IDLE_LIMIT_MIB} MiB of idle slots; a larger canvas is freed as soon as it is read.
 */
final class GpuCanvas {
    /** What a pass draws. */
    interface Scene {
        /** The game's lighting for this scene. */
        Lighting.Entry lighting();

        /** True when the enchantment glint must be drawn at instant 0 ({@code glint: frozen}). */
        boolean glintFrozen();

        /** Submits the scene, for a canvas of {@code canvas} pixels, at {@code placement}. */
        void submit(PoseStack pose, SubmitNodeStorage storage, int canvas, Placement placement);
    }

    static final int IDLE_LIMIT_MIB = 256;
    private static final long IDLE_LIMIT_BYTES = (long) IDLE_LIMIT_MIB << 20;
    /** A copy the game has not completed by then is reported, never awaited forever. */
    private static final long READBACK_TIMEOUT_NANOS = TimeUnit.SECONDS.toNanos(30);
    private static final int BLACK = 0xFF000000;
    private static final int WHITE = 0xFFFFFFFF;

    private final Map<Integer, ArrayDeque<Slot>> idle = new HashMap<>();
    private long idleBytes;
    private GpuBuffer projectionBuffer;
    /**
     * The global shader settings of the studio's passes, kept apart from the game's: screen size of the
     * canvas, game time 0 (the end portal and end gateway starfields are drawn at instant 0, as the
     * animated textures are frozen at their first image), a camera at the origin, no menu blur.
     */
    private GlobalSettingsUniform globals;
    /** Only for its fog-less buffer: the studio's passes are never fogged. */
    private FogRenderer fog;
    private Camera origin;

    /** Largest side of an RGBA8 texture the device accepts. */
    static int maxColorTextureSize() {
        return RenderSystem.getDevice().getMaxTextureSize();
    }

    /**
     * Draws {@code scene} at {@code placement} on a {@code canvas²} target cleared to
     * {@code background} and starts the copy back.
     */
    RenderPass draw(Scene scene, Placement placement, int canvas, RenderBackend.Background background)
            throws RenderFailure {
        Minecraft mc = Minecraft.getInstance();
        if (!RenderSystem.isOnRenderThread()) {
            throw new RenderFailure("game_error", "draw called outside the render thread");
        }
        if (projectionBuffer == null) {
            projectionBuffer = RenderSystem.getDevice().createBuffer(() -> "mas render projection",
                    GpuBuffer.USAGE_UNIFORM | GpuBuffer.USAGE_COPY_DST, RenderSystem.PROJECTION_MATRIX_UBO_SIZE);
            globals = new GlobalSettingsUniform();
            fog = new FogRenderer();
            origin = new Camera();
        }
        Slot slot = acquire(canvas);
        boolean started = false;
        OptionInstance<Double> glintSpeed = mc.options.glintSpeed();
        double gameGlintSpeed = glintSpeed.get();
        Matrix4fStack modelView = RenderSystem.getModelViewStack();
        GpuBuffer gameGlobals = RenderSystem.getGlobalSettingsUniform();
        GpuBufferSlice gameFog = RenderSystem.getShaderFog();
        FeatureRenderDispatcher features = mc.gameRenderer.getFeatureRenderDispatcher();
        try {
            RenderSystem.getDevice().createCommandEncoder().clearColorAndDepthTextures(slot.color,
                    background == RenderBackend.Background.WHITE ? WHITE : BLACK, slot.depth, 1.0);
            // The projection of the game's GUI item atlas, with a depth range wide enough for canvases
            // and framings far larger than an inventory slot.
            float depthRange = Math.max(1000.0F, canvas * 4.0F * Math.max(1.0F, placement.unit));
            writeProjection(canvas, depthRange);
            RenderSystem.setProjectionMatrix(projectionBuffer.slice(0L, RenderSystem.PROJECTION_MATRIX_UBO_SIZE),
                    ProjectionType.ORTHOGRAPHIC);
            globals.update(canvas, canvas, mc.options.glintStrength().get(), 0L, DeltaTracker.ZERO, 0, origin,
                    mc.options.textureFiltering().get() == TextureFilteringMethod.RGSS);
            RenderSystem.setShaderFog(fog.getBuffer(FogRenderer.FogMode.NONE));
            mc.gameRenderer.getLighting().setupFor(scene.lighting());
            if (scene.glintFrozen()) {
                // The glint offset is Util.getMillis() × glintSpeed, read at draw time: 0 draws it at
                // instant 0. Options are never saved by the agent.
                glintSpeed.set(0.0);
            }
            RenderSystem.outputColorTextureOverride = slot.colorView;
            RenderSystem.outputDepthTextureOverride = slot.depthView;
            modelView.pushMatrix().identity();
            try {
                scene.submit(new PoseStack(), features.getSubmitNodeStorage(), canvas, placement);
                features.renderAllFeatures();
                mc.renderBuffers().bufferSource().endBatch();
            } finally {
                modelView.popMatrix();
                RenderSystem.outputColorTextureOverride = null;
                RenderSystem.outputDepthTextureOverride = null;
            }
            Pass pass = new Pass(this, slot);
            RenderSystem.getDevice().createCommandEncoder().copyTextureToBuffer(slot.color, slot.buffer, 0L,
                    pass::copied, 0);
            started = true;
            return pass;
        } catch (RuntimeException failure) {
            // Nodes left by a failed submit must not leak into the game's next frame.
            features.getSubmitNodeStorage().clear();
            throw new RenderFailure("game_error", "the game failed to draw the scene: " + failure, failure);
        } finally {
            glintSpeed.set(gameGlintSpeed);
            RenderSystem.setGlobalSettingsUniform(gameGlobals);
            if (gameFog != null) {
                RenderSystem.setShaderFog(gameFog);
            }
            if (!started) {
                slot.close();
            }
        }
    }

    /** {@code CachedOrthoProjectionMatrixBuffer} of the item atlas, with a depth range of ±{@code depthRange}. */
    private void writeProjection(int canvas, float depthRange) {
        Matrix4f matrix = new Matrix4f().setOrtho(0.0F, canvas, canvas, 0.0F, -depthRange, depthRange);
        try (MemoryStack stack = MemoryStack.stackPush()) {
            ByteBuffer data = Std140Builder.onStack(stack, RenderSystem.PROJECTION_MATRIX_UBO_SIZE).putMat4f(matrix)
                    .get();
            RenderSystem.getDevice().createCommandEncoder().writeToBuffer(projectionBuffer.slice(), data);
        }
    }

    private Slot acquire(int canvas) throws RenderFailure {
        ArrayDeque<Slot> free = idle.get(canvas);
        if (free != null && !free.isEmpty()) {
            Slot slot = free.pop();
            idleBytes -= slot.bytes;
            return slot;
        }
        try {
            return new Slot(canvas);
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "cannot create a " + canvas + "x" + canvas + " render target: "
                    + failure, failure);
        }
    }

    private void release(Slot slot) {
        if (idleBytes + slot.bytes > IDLE_LIMIT_BYTES) {
            slot.close();
            return;
        }
        idle.computeIfAbsent(slot.size, size -> new ArrayDeque<>()).push(slot);
        idleBytes += slot.bytes;
    }

    /** One colour target, its depth target and the buffer it is copied into (12 bytes a pixel in all). */
    private static final class Slot {
        final int size;
        final long bytes;
        final GpuTexture color;
        final GpuTextureView colorView;
        final GpuTexture depth;
        final GpuTextureView depthView;
        final GpuBuffer buffer;

        Slot(int size) {
            this.size = size;
            this.bytes = 12L * size * size;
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

    /** One pass: the pixels are readable once the game ran the copy's completion. */
    private static final class Pass implements RenderPass {
        private final GpuCanvas owner;
        private final Slot slot;
        private final long startedNanos = System.nanoTime();
        private volatile boolean copied;
        private volatile boolean finished;

        Pass(GpuCanvas owner, Slot slot) {
            this.owner = owner;
            this.slot = slot;
        }

        /** Completion of the copy, run by the game on the render thread. */
        void copied() {
            copied = true;
            if (finished) {
                // Closed while the copy was in flight: the slot is free only now.
                owner.release(slot);
            }
        }

        @Override
        public boolean poll(byte[] into) throws RenderFailure {
            if (finished) {
                throw new RenderFailure("game_error", "this pass was already read or closed");
            }
            if (!copied) {
                if (System.nanoTime() - startedNanos > READBACK_TIMEOUT_NANOS) {
                    // The slot is never reused: the game may still write into it.
                    finished = true;
                    throw new RenderFailure("game_error", "the game did not complete the readback of a "
                            + slot.size + "x" + slot.size + " pass within "
                            + TimeUnit.NANOSECONDS.toSeconds(READBACK_TIMEOUT_NANOS) + " s");
                }
                return false;
            }
            int size = slot.size;
            if (into.length < size * 4 * size) {
                throw new RenderFailure("game_error", "pixel buffer of " + into.length + " bytes for a "
                        + size + "x" + size + " pass");
            }
            finished = true;
            try {
                slot.read(into);
            } catch (RuntimeException failure) {
                throw new RenderFailure("game_error", "cannot read the pass back: " + failure, failure);
            } finally {
                owner.release(slot);
            }
            return true;
        }

        @Override
        public void close() {
            if (finished) {
                return;
            }
            finished = true;
            if (copied) {
                owner.release(slot);
            }
        }
    }
}
