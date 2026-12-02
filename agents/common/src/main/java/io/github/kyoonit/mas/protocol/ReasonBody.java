package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonObject;

/**
 * {@code shutdown} (engine: stop the client cleanly) and {@code bye} (agent: about to quit). Both
 * carry only a non-empty {@code reason}.
 */
public final class ReasonBody implements MessageBody {
    private final String type;
    public final String reason;

    private ReasonBody(String type, String reason) {
        this.type = type;
        this.reason = reason;
    }

    public static ReasonBody shutdown(String reason) {
        return new ReasonBody("shutdown", reason);
    }

    public static ReasonBody bye(String reason) {
        return new ReasonBody("bye", reason);
    }

    static ReasonBody read(String type, Fields f) throws Fields.InvalidFieldException {
        return new ReasonBody(type, f.nonEmpty("reason"));
    }

    @Override
    public String type() {
        return type;
    }

    @Override
    public JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("reason", reason);
        return json;
    }
}
