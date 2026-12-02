package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonObject;

/** {@code welcome}: the engine accepts the session. */
public final class WelcomeBody implements MessageBody {
    /** The protocol version chosen for the session. */
    public final long protocol;
    public final String session;
    /** Game language, for example {@code en_us}. */
    public final String language;
    /** Time of day frozen in the studio world, in ticks, in [0, {@value Protocol#DAY_TICKS}). */
    public final long frozenTime;

    public WelcomeBody(long protocol, String session, String language, long frozenTime) {
        this.protocol = protocol;
        this.session = session;
        this.language = language;
        this.frozenTime = frozenTime;
    }

    static WelcomeBody read(Fields f) throws Fields.InvalidFieldException {
        Fields settings = f.object("settings");
        return new WelcomeBody(f.integer("protocol", 1, Long.MAX_VALUE), f.nonEmpty("session"),
                settings.nonEmpty("language"), settings.integer("frozenTime", 0, Protocol.DAY_TICKS - 1));
    }

    @Override
    public String type() {
        return "welcome";
    }

    @Override
    public JsonObject toJson() {
        JsonObject settings = new JsonObject();
        settings.addProperty("language", language);
        settings.addProperty("frozenTime", frozenTime);
        JsonObject json = new JsonObject();
        json.addProperty("protocol", protocol);
        json.addProperty("session", session);
        json.add("settings", settings);
        return json;
    }
}
