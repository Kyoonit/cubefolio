package io.github.kyoonit.mas.adapter.fabric121.render;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Minecraft;
import net.minecraft.client.OptionInstance;

/**
 * Off-screen drawing and readback, only through the game's GPU abstraction (decision D-16), as the
 * game draws its GUI item atlas and its picture-in-picture entities: an RGBA8 colour target and a
 * depth target of {@code canvas²} pixels, cleared to an opaque black or white, the game's drawing
 * sent into them ({@link GpuCalls.Studio}: the variant's way, an output override from 1.21.6, the
 * main render target in 1.21.5), the scene drawn through the game's render types ({@link Draw}),
 * then a copy into a buffer whose completion the game signals on a later frame (a fenced task).
 * Used on the render thread only.
 *
 * <p>Targets and buffers are kept for reuse (stable memory, wave 03 constraint), up to
 * {@value #IDLE_LIMIT_MIB} MiB of idle slots; a larger canvas is freed as soon as it is read.
 */
final class GpuCanvas {
    /** What a pass draws. */
    interface Scene {
        /** The game's lighting for this scene. */
        StudioLight lighting();

        /** True when the enchantment glint must be drawn at instant 0 ({@code glint: frozen}). */
        boolean glintFrozen();

        /** Draws the scene ({@link Draw}), for a canvas of {@code canvas} pixels, at {@code placement}. */
        void draw(PoseStack pose, int canvas, Placement placement);
    }

    static final int IDLE_LIMIT_MIB = 256;
    private static final long IDLE_LIMIT_BYTES = (long) IDLE_LIMIT_MIB << 20;
    /** A copy the game has not completed by then is reported, never awaited forever. */
    private static final long READBACK_TIMEOUT_NANOS = TimeUnit.SECONDS.toNanos(30);
    private static final int BLACK = 0xFF000000;
    private static final int WHITE = 0xFFFFFFFF;

    private final Map<Integer, ArrayDeque<Slot>> idle = new HashMap<>();
    private long idleBytes;
    /** The studio's own projection, global shader settings and fog, created on the first pass. */
    private GpuCalls.Studio studio;

    /** Largest side of an RGBA8 texture the device accepts. */
    static int maxColorTextureSize() {
        return GpuCalls.maxTextureSize();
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
        if (studio == null) {
            studio = new GpuCalls.Studio();
        }
        Slot slot = acquire(canvas);
        boolean started = false;
        OptionInstance<Double> glintSpeed = mc.options.glintSpeed();
        double gameGlintSpeed = glintSpeed.get();
        try {
            slot.targets.clear(background == RenderBackend.Background.WHITE ? WHITE : BLACK);
            if (scene.glintFrozen()) {
                // The glint offset is Util.getMillis() × glintSpeed, read at draw time: 0 draws it at
                // instant 0. Options are never saved by the agent.
                glintSpeed.set(0.0);
            }
            // The projection of the game's GUI item atlas, with a depth range wide enough for canvases
            // and framings far larger than an inventory slot.
            float depthRange = Math.max(1000.0F, canvas * 4.0F * Math.max(1.0F, placement.unit));
            studio.draw(slot.targets, canvas, depthRange, scene.lighting(),
                    () -> Draw.run(() -> scene.draw(new PoseStack(), canvas, placement)));
            Pass pass = new Pass(this, slot);
            slot.targets.copy(pass::copied);
            started = true;
            return pass;
        } catch (RuntimeException failure) {
            // What a failed scene left must not leak into the game's next frame.
            Draw.discard();
            throw new RenderFailure("game_error", "the game failed to draw the scene: " + failure, failure);
        } finally {
            glintSpeed.set(gameGlintSpeed);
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
                slot.targets.read(into);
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
