package io.github.kyoonit.mas.protocol;

/** The outcome of {@link MessageCodec#decode(String)}: a message, or the reason it was refused. */
public final class DecodeResult {
    private final Message message;
    private final DecodeError error;
    private final String detail;
    private final String id;

    private DecodeResult(Message message, DecodeError error, String detail, String id) {
        this.message = message;
        this.error = error;
        this.detail = detail;
        this.id = id;
    }

    static DecodeResult accepted(Message message) {
        return new DecodeResult(message, null, null, message.id());
    }

    static DecodeResult refused(DecodeError error, String detail, String id) {
        return new DecodeResult(null, error, detail, id);
    }

    public boolean isOk() {
        return message != null;
    }

    /** The decoded message. */
    public Message message() {
        if (message == null) {
            throw new IllegalStateException("refused (" + error.code() + "): " + detail);
        }
        return message;
    }

    /** Why the line was refused, or null when it was accepted. */
    public DecodeError error() {
        return error;
    }

    /** Human-readable explanation of the refusal, or null when the line was accepted. */
    public String detail() {
        return detail;
    }

    /** Identifier of the message when it could be read, so that an error can answer it; may be null. */
    public String id() {
        return id;
    }

    @Override
    public String toString() {
        return isOk() ? "accepted " + message.type() + " " + message.id() : "refused " + error.code() + ": " + detail;
    }
}
