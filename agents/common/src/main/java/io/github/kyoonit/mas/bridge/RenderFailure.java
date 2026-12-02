package io.github.kyoonit.mas.bridge;

/**
 * A render or an enumeration that cannot succeed. {@link #code} is one of the {@code failed} codes
 * of AGENT_PROTOCOL.md (section 4): {@code unknown_target}, {@code unsupported},
 * {@code empty_render}, {@code clipped}, {@code canvas_too_large}, {@code game_error},
 * {@code io_error}. Never answered with a substitute image (I-1).
 */
public final class RenderFailure extends Exception {
    private static final long serialVersionUID = 1L;

    public final String code;

    public RenderFailure(String code, String message) {
        super(message);
        this.code = code;
    }

    public RenderFailure(String code, String message, Throwable cause) {
        super(message, cause);
        this.code = code;
    }
}
