package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** {@code ready}: the studio world is ready; counts of the game's registries and its languages. */
public final class ReadyBody implements MessageBody {
    public final long items;
    public final long blocks;
    public final long entities;
    /** Language codes as the game writes them, at least one. */
    public final List<String> languages;
    /** Folder name of the studio world. */
    public final String world;
    /** True when this session created the studio world. */
    public final boolean created;

    public ReadyBody(long items, long blocks, long entities, List<String> languages, String world, boolean created) {
        this.items = items;
        this.blocks = blocks;
        this.entities = entities;
        this.languages = Collections.unmodifiableList(new ArrayList<String>(languages));
        this.world = world;
        this.created = created;
    }

    static ReadyBody read(Fields f) throws Fields.InvalidFieldException {
        Fields registries = f.object("registries");
        Fields studio = f.object("studio");
        return new ReadyBody(registries.integer("items", 0, Long.MAX_VALUE),
                registries.integer("blocks", 0, Long.MAX_VALUE), registries.integer("entities", 0, Long.MAX_VALUE),
                f.nonEmptyStrings("languages", 1), studio.nonEmpty("world"), studio.bool("created"));
    }

    @Override
    public String type() {
        return "ready";
    }

    @Override
    public JsonObject toJson() {
        JsonObject registries = new JsonObject();
        registries.addProperty("items", items);
        registries.addProperty("blocks", blocks);
        registries.addProperty("entities", entities);
        JsonArray codes = new JsonArray();
        for (String code : languages) {
            codes.add(new JsonPrimitive(code));
        }
        JsonObject studio = new JsonObject();
        studio.addProperty("world", world);
        studio.addProperty("created", created);
        JsonObject json = new JsonObject();
        json.add("registries", registries);
        json.add("languages", codes);
        json.add("studio", studio);
        return json;
    }
}
