package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonObject;

/** {@code log}: a line useful for diagnosis, copied into the session log by the engine. */
public final class LogBody implements MessageBody {
    /** One of {@link Protocol#LOG_LEVELS}. */
    public final String level;
    public final String message;

    public LogBody(String level, String message) {
        this.level = level;
        this.message = message;
    }

    static LogBody read(Fields f) throws Fields.InvalidFieldException {
        return new LogBody(f.oneOf("level", Protocol.LOG_LEVELS), f.nonEmpty("message"));
    }

    @Override
    public String type() {
        return "log";
    }

    @Override
    public JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("level", level);
        json.addProperty("message", message);
        return json;
    }
}
