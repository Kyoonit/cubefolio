package io.github.kyoonit.mas.bridge;

/**
 * What each adapter of agents/adapters/* provides to the common agent (docs/ARCHITECTURE.md, 3.5).
 * Wave 02 needs describe, enterStudio and shutdown; the render methods arrive with wave 03.
 *
 * <p>The common agent calls these methods from its own thread. An implementation hands the work
 * to the game thread itself (the game's task queue) and never blocks the caller for long.
 */
public interface GameBridge {
    /**
     * Facts for {@code hello}: agent, game, graphics backend and card, capabilities. Called once,
     * after {@link io.github.kyoonit.mas.session.MasAgent#start} (the window and its graphics
     * context exist by then). Capabilities are the real ones of this adapter, never a promise.
     */
    GameDescription describe();

    /**
     * Creates or opens the studio world of this game version, then freezes time, weather and
     * simulation (D-09). Returns at once; calls exactly one of {@link StudioListener#ready} or
     * {@link StudioListener#failed}, from any thread.
     */
    void enterStudio(StudioSettings settings, StudioListener listener);

    /** Asks the game to close cleanly (world saved, window closed). Returns at once. */
    void shutdown(String reason);

    /**
     * Game access for {@code enumerate} and {@code render} (wave 03), used on the render thread
     * only, through {@code MasAgent#renderFrame}. Null when this adapter renders nothing: the agent
     * then answers those messages with {@code unsupported}. Called once, after {@link #describe}.
     */
    default RenderBackend renderBackend() {
        return null;
    }
}
