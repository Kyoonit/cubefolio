package io.github.kyoonit.mas.protocol;

/**
 * Why a line was refused, checked in this order. Same codes as DECODE_ERROR_CODES in
 * packages/contracts/src/agentProtocol.ts.
 */
public enum DecodeError {
    /** Too long, not strict JSON (RFC 8259), nested too deep, or not a JSON object. */
    MALFORMED("malformed"),
    /** v, type, id, re or body missing or of the wrong type. */
    INVALID_ENVELOPE("invalid_envelope"),
    /** v is not a supported protocol version. */
    UNSUPPORTED_VERSION("unsupported_version"),
    /** type is not a message this side knows. */
    UNKNOWN_TYPE("unknown_type"),
    /** body does not match the schema of its type. */
    INVALID_BODY("invalid_body");

    private final String code;

    DecodeError(String code) {
        this.code = code;
    }

    /** The wire code, for example {@code invalid_body}. */
    public String code() {
        return code;
    }
}
