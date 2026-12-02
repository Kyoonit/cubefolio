package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonObject;

/** {@code error}: sent by either side; a fatal error closes the session. */
public final class ErrorBody implements MessageBody {
    /** A snake_case code; the known codes are listed in docs/AGENT_PROTOCOL.md. */
    public final String code;
    public final String message;
    public final boolean fatal;

    public ErrorBody(String code, String message, boolean fatal) {
        this.code = code;
        this.message = message;
        this.fatal = fatal;
    }

    static ErrorBody read(Fields f) throws Fields.InvalidFieldException {
        return new ErrorBody(f.snakeCase("code"), f.nonEmpty("message"), f.bool("fatal"));
    }

    @Override
    public String type() {
        return "error";
    }

    @Override
    public JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("code", code);
        json.addProperty("message", message);
        json.addProperty("fatal", fatal);
        return json;
    }
}
