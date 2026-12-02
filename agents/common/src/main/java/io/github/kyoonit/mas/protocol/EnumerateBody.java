package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** {@code enumerate}: the engine asks for the elements of the given kinds (AGENT_PROTOCOL.md, section 4.1). */
public final class EnumerateBody implements MessageBody {
    /** At least one of {@link Protocol#ENTRY_KINDS}; duplicates are allowed, as in the schema. */
    public final List<String> kinds;
    public final boolean includeVariants;
    /**
     * Optional entity variants; {@link EntityVariantOptions#DEFAULTS} when the field is absent or null
     * (never null here). Read only when {@link #kinds} holds {@code entity}.
     */
    public final EntityVariantOptions entityVariants;
    /** Whether the message carried {@code entityVariants}: written back only then. */
    private final boolean entityVariantsGiven;

    public EnumerateBody(List<String> kinds, boolean includeVariants) {
        this(kinds, includeVariants, null);
    }

    /** {@code entityVariants} null: the defaults, and the field is not written. */
    public EnumerateBody(List<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants) {
        this.kinds = Collections.unmodifiableList(new ArrayList<String>(kinds));
        this.includeVariants = includeVariants;
        this.entityVariants = entityVariants == null ? EntityVariantOptions.DEFAULTS : entityVariants;
        this.entityVariantsGiven = entityVariants != null;
    }

    static EnumerateBody read(Fields f) throws Fields.InvalidFieldException {
        List<String> kinds = f.oneOfEach("kinds", Protocol.ENTRY_KINDS, 1);
        boolean includeVariants = f.bool("includeVariants");
        Fields options = f.optionalObject("entityVariants");
        return new EnumerateBody(kinds, includeVariants, options == null ? null : EntityVariantOptions.read(options));
    }

    @Override
    public String type() {
        return "enumerate";
    }

    @Override
    public JsonObject toJson() {
        JsonArray array = new JsonArray();
        for (String kind : kinds) {
            array.add(new JsonPrimitive(kind));
        }
        JsonObject json = new JsonObject();
        json.add("kinds", array);
        json.addProperty("includeVariants", includeVariants);
        if (entityVariantsGiven) {
            json.add("entityVariants", entityVariants.toJson());
        }
        return json;
    }
}
