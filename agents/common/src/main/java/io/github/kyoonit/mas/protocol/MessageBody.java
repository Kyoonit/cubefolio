package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonObject;

/** The body of a protocol message. Each implementation is immutable and knows its message type. */
public interface MessageBody {
    /** The message type, for example {@code hello}. */
    String type();

    /** The body as JSON, with every field of the schema. */
    JsonObject toJson();
}
