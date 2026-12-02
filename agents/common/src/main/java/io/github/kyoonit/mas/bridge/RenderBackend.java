package io.github.kyoonit.mas.bridge;

import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.util.List;
import java.util.Set;

/**
 * Access to the game for enumeration and rendering (wave 03). Every method runs on the game's
 * render thread: the job scheduler of agents/common calls them from {@code MasAgent#renderFrame},
 * which the adapter calls once per frame. An adapter only reaches into the game here; agents/common
 * merges entries, computes variant keys, frames, composites the two passes, checks, encodes and
 * writes (wave 03, section 7).
 */
public interface RenderBackend {
    /** Largest square target this adapter can draw and read back, in pixels ({@code maxCanvas}). */
    int maxCanvas();

    /**
     * Lists the elements of the given kinds ({@code item}, {@code block}, {@code entity}) in the
     * game's order: every creative stack, every registry item absent from the creative inventory,
     * and, for {@code block}, the default state of each block without an item plus the assemblies
     * of {@code catalog/assemblies.json}. The same stack may appear once per creative tab:
     * agents/common merges entries with the same kind, id and data. May run for seconds; heartbeats
     * continue meanwhile.
     *
     * @throws RenderFailure with code {@code game_error} when the game cannot be read
     */
    List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants) throws RenderFailure;

    /**
     * {@link #enumerate(Set, boolean)} with the optional entity variants of {@code enumerate}
     * (wave 04): agents/common always calls this one. An adapter that lists entities overrides it and
     * builds its entity entries with {@code catalog.EntityEntries}; the default ignores the options.
     *
     * @throws RenderFailure with code {@code game_error} when the game cannot be read
     */
    default List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants)
            throws RenderFailure {
        return enumerate(kinds, includeVariants);
    }

    /**
     * Resolves a target to the game's object (stack, block state, assembly, entity) from its
     * {@code data}, exactly as {@link #enumerate} gave it. For an {@code entity}: creates the entity
     * from its registered type, applies the variant's data, sets the standard pose; nothing is
     * simulated, and {@link #release} drops it, so the studio world stays empty (wave 04, 6.3).
     *
     * @throws RenderFailure {@code unknown_target}, {@code unsupported} or {@code game_error}
     */
    Prepared prepare(RenderTarget target) throws RenderFailure;

    /**
     * Starts one pass: draws {@code target} placed by {@code placement} on a square target of
     * {@code canvas} pixels cleared to the opaque {@code background}, with the lighting and the
     * transform of its render type, then starts copying the pixels back.
     *
     * @throws RenderFailure {@code canvas_too_large} or {@code game_error}
     */
    RenderPass draw(Prepared target, Placement placement, int canvas, Background background) throws RenderFailure;

    /** Frees what {@link #prepare} kept. Never throws. */
    void release(Prepared target);

    /** Clear colour of a pass (D-08). */
    enum Background {
        BLACK, WHITE
    }

    /** A resolved target. */
    interface Prepared {
        /**
         * Placement of the first (trial) render of a framed target, chosen so that the whole scene
         * fits, for example a smaller unit for a two-block door. Not used for {@code inventory},
         * always drawn at {@link Placement#SLOT}.
         */
        Placement initialPlacement();
    }
}
