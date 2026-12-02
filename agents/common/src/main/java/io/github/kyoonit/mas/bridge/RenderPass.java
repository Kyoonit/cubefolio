package io.github.kyoonit.mas.bridge;

/** One pass of {@link RenderBackend#draw}: the pixels arrive on a later frame, or at once. */
public interface RenderPass {
    /**
     * Called once per frame on the render thread until it returns true. Then {@code into} holds the
     * {@code canvas × canvas} pixels, 4 bytes each (R, G, B, A as the game wrote them), top row
     * first. {@code into} is at least {@code canvas × canvas × 4} bytes long and is reused by the
     * caller: the pass keeps no reference to it.
     *
     * @throws RenderFailure {@code game_error} when the copy failed
     */
    boolean poll(byte[] into) throws RenderFailure;

    /**
     * Abandons the pass (job cancelled or failed) and frees its resources. Never throws. The job
     * scheduler also calls it once after {@link #poll} returned true, when it no longer needs the
     * pass: it then only frees what is left, and must accept being called in either case.
     */
    void close();
}
