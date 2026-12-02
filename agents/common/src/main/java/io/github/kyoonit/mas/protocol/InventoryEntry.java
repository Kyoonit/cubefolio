package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** One element of an {@code inventory} message (AGENT_PROTOCOL.md, section 5). */
public final class InventoryEntry {
    /** Numeric identity before 1.13. */
    public static final class Legacy {
        public final long numericId;
        public final long meta;
        public final String unlocalizedName;

        public Legacy(long numericId, long meta, String unlocalizedName) {
            this.numericId = numericId;
            this.meta = meta;
            this.unlocalizedName = unlocalizedName;
        }
    }

    /** Entity facts (wave 04). */
    public static final class Entity {
        /** One of {@link Protocol#ENTITY_GROUPS}. */
        public final String group;
        public final boolean spawnable;

        public Entity(String group, boolean spawnable) {
            this.group = group;
            this.spawnable = spawnable;
        }
    }

    /** One of {@link Protocol#ENTRY_KINDS}. */
    public final String kind;
    public final String id;
    /** Variant key, or null. */
    public final String variant;
    /** Values are String, Number or Boolean. */
    public final Map<String, Object> variantProps;
    public final boolean isBlock;
    /** Display names by language code; {@code en_us} is required. */
    public final Map<String, String> names;
    public final boolean creativeIn;
    public final List<String> tabs;
    /** Rank in the game's full creative listing, or null. */
    public final Long creativeOrder;
    public final long maxStackSize;
    /** Each one of {@link Protocol#ENTRY_TRAITS}. */
    public final List<String> traits;
    /** Before 1.13, otherwise null. */
    public final Legacy legacy;
    public final boolean codeDriven;
    /** Values are String, Number, Boolean or null. */
    public final Map<String, Object> renderHints;
    /** Opaque data given back in {@code render.target.data}. Do not modify. */
    public final JsonObject data;
    /** Entities only, otherwise null. */
    public final Entity entity;

    public InventoryEntry(String kind, String id, String variant, Map<String, Object> variantProps, boolean isBlock,
            Map<String, String> names, boolean creativeIn, List<String> tabs, Long creativeOrder, long maxStackSize,
            List<String> traits, Legacy legacy, boolean codeDriven, Map<String, Object> renderHints, JsonObject data,
            Entity entity) {
        if (kind == null || id == null || variantProps == null || names == null || tabs == null || traits == null
                || renderHints == null || data == null) {
            throw new NullPointerException("only variant, creativeOrder, legacy and entity may be null");
        }
        this.kind = kind;
        this.id = id;
        this.variant = variant;
        this.variantProps = Collections.unmodifiableMap(new LinkedHashMap<String, Object>(variantProps));
        this.isBlock = isBlock;
        this.names = Collections.unmodifiableMap(new LinkedHashMap<String, String>(names));
        this.creativeIn = creativeIn;
        this.tabs = Collections.unmodifiableList(new ArrayList<String>(tabs));
        this.creativeOrder = creativeOrder;
        this.maxStackSize = maxStackSize;
        this.traits = Collections.unmodifiableList(new ArrayList<String>(traits));
        this.legacy = legacy;
        this.codeDriven = codeDriven;
        this.renderHints = Collections.unmodifiableMap(new LinkedHashMap<String, Object>(renderHints));
        this.data = data;
        this.entity = entity;
    }

    static InventoryEntry read(Fields f) throws Fields.InvalidFieldException {
        String kind = f.oneOf("kind", Protocol.ENTRY_KINDS);
        String id = f.matching("id", Protocol.GAME_ID, Integer.MAX_VALUE);
        String variant = f.nullableMatching("variant", Protocol.VARIANT_KEY, Protocol.MAX_VARIANT_KEY_LENGTH);
        Map<String, Object> variantProps = f.primitives("variantProps", false);
        boolean isBlock = f.bool("isBlock");
        Fields namesField = f.object("names");
        namesField.nonEmpty("en_us");
        Map<String, String> names = f.nonEmptyStringValues("names");
        Fields creative = f.object("creative");
        boolean creativeIn = creative.bool("in");
        List<String> tabs = creative.nonEmptyStrings("tabs", 0);
        Long order = creative.nullableInteger("order", 0, Long.MAX_VALUE);
        long maxStackSize = f.integer("maxStackSize", 0, Long.MAX_VALUE);
        List<String> traits = f.oneOfEach("traits", Protocol.ENTRY_TRAITS, 0);
        Fields legacyField = f.nullableObject("legacy");
        Legacy legacy = legacyField == null ? null
                : new Legacy(legacyField.integer("numericId", 0, Long.MAX_VALUE),
                        legacyField.integer("meta", 0, Long.MAX_VALUE), legacyField.nonEmpty("unlocalizedName"));
        boolean codeDriven = f.bool("codeDriven");
        Map<String, Object> renderHints = f.primitives("renderHints", true);
        JsonObject data = f.anyObject("data");
        Fields entityField = f.nullableObject("entity");
        Entity entity = entityField == null ? null
                : new Entity(entityField.oneOf("group", Protocol.ENTITY_GROUPS), entityField.bool("spawnable"));
        return new InventoryEntry(kind, id, variant, variantProps, isBlock, names, creativeIn, tabs, order,
                maxStackSize, traits, legacy, codeDriven, renderHints, data, entity);
    }

    /**
     * Checks this entry against the schema, as the engine will.
     *
     * @return null when valid, otherwise the problem, naming the field
     */
    public String problem() {
        try {
            read(new Fields(toJson(), ""));
            return null;
        } catch (Fields.InvalidFieldException e) {
            return e.getMessage();
        } catch (IllegalArgumentException e) {
            return e.getMessage();
        }
    }

    JsonObject toJson() {
        JsonObject creative = new JsonObject();
        creative.addProperty("in", creativeIn);
        creative.add("tabs", strings(tabs));
        if (creativeOrder == null) {
            creative.add("order", JsonNull.INSTANCE);
        } else {
            creative.addProperty("order", creativeOrder);
        }
        JsonObject namesJson = new JsonObject();
        for (Map.Entry<String, String> name : names.entrySet()) {
            namesJson.addProperty(name.getKey(), name.getValue());
        }
        JsonObject json = new JsonObject();
        json.addProperty("kind", kind);
        json.addProperty("id", id);
        if (variant == null) {
            json.add("variant", JsonNull.INSTANCE);
        } else {
            json.addProperty("variant", variant);
        }
        json.add("variantProps", primitives(variantProps));
        json.addProperty("isBlock", isBlock);
        json.add("names", namesJson);
        json.add("creative", creative);
        json.addProperty("maxStackSize", maxStackSize);
        json.add("traits", strings(traits));
        if (legacy == null) {
            json.add("legacy", JsonNull.INSTANCE);
        } else {
            JsonObject legacyJson = new JsonObject();
            legacyJson.addProperty("numericId", legacy.numericId);
            legacyJson.addProperty("meta", legacy.meta);
            legacyJson.addProperty("unlocalizedName", legacy.unlocalizedName);
            json.add("legacy", legacyJson);
        }
        json.addProperty("codeDriven", codeDriven);
        json.add("renderHints", primitives(renderHints));
        json.add("data", data);
        if (entity == null) {
            json.add("entity", JsonNull.INSTANCE);
        } else {
            JsonObject entityJson = new JsonObject();
            entityJson.addProperty("group", entity.group);
            entityJson.addProperty("spawnable", entity.spawnable);
            json.add("entity", entityJson);
        }
        return json;
    }

    private static JsonArray strings(List<String> values) {
        JsonArray array = new JsonArray();
        for (String value : values) {
            array.add(new JsonPrimitive(value));
        }
        return array;
    }

    /** String, Number and Boolean values as JSON primitives, null as JSON null; anything else as its text. */
    private static JsonObject primitives(Map<String, Object> values) {
        JsonObject json = new JsonObject();
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            json.add(entry.getKey(), primitive(entry.getValue()));
        }
        return json;
    }

    /** @throws IllegalArgumentException for a value that is not a String, a Number, a Boolean or null */
    static JsonElement primitive(Object value) {
        if (value == null) {
            return JsonNull.INSTANCE;
        } else if (value instanceof String) {
            return new JsonPrimitive((String) value);
        } else if (value instanceof Number) {
            return new JsonPrimitive((Number) value);
        } else if (value instanceof Boolean) {
            return new JsonPrimitive((Boolean) value);
        }
        throw new IllegalArgumentException("a value of type " + value.getClass().getName()
                + " is not a string, a number or a boolean");
    }
}
