package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * {@code cancel}: {@code all} cancels every job not yet started ({@code jobs} is then empty);
 * otherwise the listed jobs not yet started. Unknown identifiers are ignored.
 */
public final class CancelBody implements MessageBody {
    public final boolean all;
    public final List<String> jobs;

    public CancelBody(boolean all, List<String> jobs) {
        this.all = all;
        this.jobs = Collections.unmodifiableList(new ArrayList<String>(jobs));
    }

    static CancelBody read(Fields f) throws Fields.InvalidFieldException {
        return new CancelBody(f.bool("all"), f.matchingEach("jobs", Protocol.JOB_ID, Protocol.MAX_JOB_ID_LENGTH));
    }

    @Override
    public String type() {
        return "cancel";
    }

    @Override
    public JsonObject toJson() {
        JsonArray array = new JsonArray();
        for (String job : jobs) {
            array.add(new JsonPrimitive(job));
        }
        JsonObject json = new JsonObject();
        json.addProperty("all", all);
        json.add("jobs", array);
        return json;
    }
}
