package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

/** {@code heartbeat}: sent by the agent every 2 seconds, even during a long render. */
public final class HeartbeatBody implements MessageBody {
    /** One of {@link Protocol#AGENT_STATES}. */
    public final String state;
    /** The job being worked on, or null. */
    public final String job;
    public final long memoryMb;

    public HeartbeatBody(String state, String job, long memoryMb) {
        this.state = state;
        this.job = job;
        this.memoryMb = memoryMb;
    }

    static HeartbeatBody read(Fields f) throws Fields.InvalidFieldException {
        return new HeartbeatBody(f.oneOf("state", Protocol.AGENT_STATES), f.nullableBounded("job", Integer.MAX_VALUE),
                f.integer("memoryMb", 0, Long.MAX_VALUE));
    }

    @Override
    public String type() {
        return "heartbeat";
    }

    @Override
    public JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("state", state);
        if (job == null) {
            json.add("job", JsonNull.INSTANCE);
        } else {
            json.addProperty("job", job);
        }
        json.addProperty("memoryMb", memoryMb);
        return json;
    }
}
