package io.github.kyoonit.mas.protocol;

/** One protocol message: the envelope ({@code v}, {@code type}, {@code id}, {@code re}) and its body. */
public final class Message {
    private final long v;
    private final String id;
    private final String re;
    private final MessageBody body;

    /**
     * @param v protocol version
     * @param id identifier chosen by the sender, 1 to {@value Protocol#MAX_MESSAGE_ID_LENGTH} characters
     * @param re identifier of the message this one answers, or null
     * @param body the content; it gives the message type
     */
    public Message(long v, String id, String re, MessageBody body) {
        if (id == null || body == null) {
            throw new NullPointerException("id and body are required");
        }
        this.v = v;
        this.id = id;
        this.re = re;
        this.body = body;
    }

    /** A message in the current protocol version. */
    public static Message of(String id, String re, MessageBody body) {
        return new Message(Protocol.VERSION, id, re, body);
    }

    public long v() {
        return v;
    }

    public String type() {
        return body.type();
    }

    public String id() {
        return id;
    }

    /** Identifier of the message this one answers, or null. */
    public String re() {
        return re;
    }

    public MessageBody body() {
        return body;
    }

    @Override
    public String toString() {
        return "Message[v=" + v + ", type=" + type() + ", id=" + id + ", re=" + re + ", body=" + body.toJson() + "]";
    }
}
