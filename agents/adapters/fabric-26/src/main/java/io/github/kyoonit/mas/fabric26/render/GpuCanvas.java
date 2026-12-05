package io.github.kyoonit.mas.fabric26.render;

import com.mojang.blaze3d.ProjectionType;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import io.github.kyoonit.mas.fabric26.AgentHooks;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Minecraft;
import net.minecraft.client.TextureFilteringMethod;
import net.minecraft.client.renderer.GlobalSettingsUniform;
import net.minecraft.client.renderer.Projection;
import net.minecraft.client.renderer.ProjectionMatrixBuffer;
import net.minecraft.client.renderer.SubmitNodeStorage;
import net.minecraft.client.renderer.state.OptionsRenderState;
import org.joml.Matrix4fStack;
import org.joml.Vector4f;
import org.joml.Vector4fc;

/**
 * Off-screen drawing and readback, only through the game's GPU abstraction (decision D-16): an
 * RGBA8 colour target and a depth target of {@code canvas²} pixels, cleared to an opaque black or
 * white, the scene drawn by the game's feature dispatcher as its GUI item atlas does, then a copy
 * into a mapped buffer whose completion the game signals on a later frame. Used on the render
 * thread only. The GPU abstraction's types are named only in {@link GpuCalls}, one class per source
 * variant (their package moved in 26.3): this class compiles against each version of the family.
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
    private static final Vector4fc BLACK = new Vector4f(0.0F, 0.0F, 0.0F, 1.0F);
    private static final Vector4fc WHITE = new Vector4f(1.0F, 1.0F, 1.0F, 1.0F);

    private final Map<Integer, ArrayDeque<Slot>> idle = new HashMap<>();
    private long idleBytes;
    private Projection projection;
    private ProjectionMatrixBuffer projectionBuffer;
    private SubmitNodeStorage storage;
    /**
     * The global shader settings of the studio's passes, kept apart from the game's: screen size of the
     * canvas, game time 0 (the end portal and end gateway starfields are drawn at instant 0, as the
     * animated textures are frozen at their first image), no camera, no menu blur.
     */
    private GlobalSettingsUniform globals;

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
        if (projection == null) {
            projection = new Projection();
            projectionBuffer = new ProjectionMatrixBuffer("mas render");
            storage = new SubmitNodeStorage();
            globals = new GlobalSettingsUniform();
        }
        Slot slot = acquire(canvas);
        boolean started = false;
        OptionsRenderState options = mc.gameRenderer.gameRenderState().optionsRenderState;
        double glintSpeed = options.glintSpeed;
        Matrix4fStack modelView = RenderSystem.getModelViewStack();
        var gameGlobals = RenderSystem.getGlobalSettingsUniform();
        try {
            slot.targets.clear(background == RenderBackend.Background.WHITE ? WHITE : BLACK);
            // The projection of the game's GUI item atlas, with a depth range wide enough for canvases
            // and framings far larger than an inventory slot (proved in wave 01).
            float depthRange = Math.max(1000.0F, canvas * 4.0F * Math.max(1.0F, placement.unit));
            projection.setupOrtho(-depthRange, depthRange, canvas, canvas, true);
            RenderSystem.setProjectionMatrix(projectionBuffer.getBuffer(projection), ProjectionType.ORTHOGRAPHIC);
            GameCalls.updateGlobals(globals, canvas, canvas, options.glintStrength,
                    options.textureFiltering == TextureFilteringMethod.RGSS);
            mc.gameRenderer.lighting().setupFor(scene.lighting());
            if (scene.glintFrozen()) {
                // The glint offset is Util.getMillis() × glintSpeed: 0 draws it at instant 0.
                options.glintSpeed = 0.0;
            }
            modelView.pushMatrix().identity();
            // Full level light while the scene is submitted and drawn (LevelLightMixin): a falling
            // block's model is lit by the level's light engine when its node is drawn.
            AgentHooks.studioDrawing(true);
            try {
                scene.submit(new PoseStack(), storage, canvas, placement);
                slot.targets.drawFeatures(mc.gameRenderer.featureRenderDispatcher(), storage);
            } finally {
                AgentHooks.studioDrawing(false);
                modelView.popMatrix();
            }
            Pass pass = new Pass(this, slot);
            slot.targets.readback(pass::copied);
            started = true;
            return pass;
        } catch (RuntimeException failure) {
            // Nodes left by a failed submit must not leak into the next draw.
            storage = new SubmitNodeStorage();
            throw new RenderFailure("game_error", "the game failed to draw the scene: " + failure, failure);
        } finally {
            options.glintSpeed = glintSpeed;
            RenderSystem.setGlobalSettingsUniform(gameGlobals);
            if (!started) {
                slot.close();
            }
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
        final GpuCalls.Targets targets;

        Slot(int size) {
            this.size = size;
            this.bytes = 12L * size * size;
            this.targets = new GpuCalls.Targets(size);
        }

        void close() {
            targets.close();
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
                slot.targets.read(size, into);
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
