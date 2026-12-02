package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

/** {@code failed}: a job that produced no file (AGENT_PROTOCOL.md, section 4). Never a substitute image (I-1). */
public final class FailedBody implements MessageBody {
    public final String job;
    /** One of {@link Protocol#RENDER_FAILURE_CODES}. */
    public final String code;
    public final String message;
    /** Stack trace or measure behind the failure, or null. */
    public final String detail;

    public FailedBody(String job, String code, String message, String detail) {
        this.job = job;
        this.code = code;
        this.message = message;
        this.detail = detail;
    }

    static FailedBody read(Fields f) throws Fields.InvalidFieldException {
        return new FailedBody(f.matching("job", Protocol.JOB_ID, Protocol.MAX_JOB_ID_LENGTH),
                f.oneOf("code", Protocol.RENDER_FAILURE_CODES), f.nonEmpty("message"), f.nullableString("detail"));
    }

    @Override
    public String type() {
        return "failed";
    }

    @Override
    public JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("job", job);
        json.addProperty("code", code);
        json.addProperty("message", message);
        if (detail == null) {
            json.add("detail", JsonNull.INSTANCE);
        } else {
            json.addProperty("detail", detail);
        }
        return json;
    }
}
