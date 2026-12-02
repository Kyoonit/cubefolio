package io.github.kyoonit.mas.catalog;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.github.kyoonit.mas.protocol.MessageCodec;
import io.github.kyoonit.mas.protocol.Protocol;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The entity catalog of an adapter family, {@code catalog/entities.json} in its resources
 * ({@code mas-entity-catalog/1}, wave 04, sections 6.1 and 6.2; RENDERING_GUIDE.md, section 8). Only
 * names of properties and values: nothing of the game (I-4).
 *
 * <pre>
 * {
 *   "schema": "mas-entity-catalog/1",
 *   "family": "fabric-26",
 *   "groups": { "minecraft:zombie": "monster", "minecraft:villager": "villager", … },
 *   "entities": {
 *     "minecraft:sheep": {
 *       "dimensions": [
 *         { "name": "color", "values": [ { "key": "white", "nbt": "{Color:0b}" }, … ] }
 *       ],
 *       "baby": "{Age:-24000}"
 *     },
 *     "minecraft:cat": {
 *       "dimensions": [
 *         { "name": "variant", "discover": "registry:minecraft:cat_variant", "nbt": "{variant:\"$value\"}" }
 *       ]
 *     },
 *     "minecraft:villager": {
 *       "dimensions": [
 *         { "name": "type", "discover": "registry:minecraft:villager_type", "nbt": "…$value…" },
 *         { "name": "profession", "discover": "registry:minecraft:villager_profession", "nbt": "…" },
 *         { "name": "level", "option": "villagerLevels", "values": [ { "key": "novice", "nbt": "…" }, … ] }
 *       ]
 *     }
 *   }
 * }
 * </pre>
 *
 * Rules, all checked by {@link #load} (an invalid catalog is a defect of the adapter, never skipped):
 *
 * <ul>
 * <li>{@code schema} is {@code mas-entity-catalog/1}; {@code family} is not empty.</li>
 * <li>{@code groups}: identifier → one of {@code Protocol.ENTITY_GROUPS}. The explicit table of the
 * family, complete for the entities of its versions; it wins over the game's category.</li>
 * <li>{@code entities}: identifier → its variant dimensions (may be empty) and an optional
 * {@code baby} SNBT fragment (present only for types that have babies).</li>
 * <li>A dimension has a {@code name} ({@code [a-z_]+}, unique within the entity) and exactly one of
 * {@code values} (non-empty list of {@code key} + {@code nbt}) or {@code discover} (a source name for
 * {@link VariantValueSource}) with an {@code nbt} template holding {@code $value}, and an optional
 * {@code exclude} (raw values to skip).</li>
 * <li>A value key is {@code [a-z0-9_-]+} (no dot: the dot separates dimensions in the variant key) and
 * unique within its dimension; an {@code nbt} fragment is a non-empty SNBT compound, parsed by the
 * adapter with the game's own parser.</li>
 * <li>{@code option}, optional: {@code villagerLevels} (only when that option is on),
 * {@code tropicalFish:named} or {@code tropicalFish:all} (only in that mode). Without it the
 * dimension is always used.</li>
 * </ul>
 *
 * <p>Details of the reading (wave 04, agents/common lot): identifiers of {@code groups} and
 * {@code entities} match {@link Protocol#GAME_ID}; every field not listed above is refused;
 * {@code dimensions} absent means no dimension; {@code exclude} and a dimension-level {@code nbt} are
 * only allowed with {@code discover}; the name {@code age} is reserved (it marks babies in
 * {@code variantProps}); an SNBT compound is a text that starts with an opening brace and ends with
 * a closing brace once trimmed and holds something between them (the adapter parses it). The message of
 * the {@link IllegalArgumentException} starts with the JSON path of the first broken rule, for example
 * {@code entities["minecraft:cat"].dimensions[0].nbt: …}; {@code $} is the whole document.
 */
public final class EntityCatalog {
    public static final String SCHEMA = "mas-entity-catalog/1";
    /** The placeholder of a {@code discover} template. */
    public static final String VALUE = "$value";
    /** Values of a dimension's {@code option}. */
    public static final List<String> OPTIONS = Collections.unmodifiableList(
            Arrays.asList("villagerLevels", "tropicalFish:named", "tropicalFish:all"));

    private static final Charset UTF_8 = Charset.forName("UTF-8");
    private static final Pattern DIMENSION_NAME = Pattern.compile("[a-z_]+");
    private static final Pattern VALUE_KEY = Pattern.compile("[a-z0-9_-]+");
    private static final String RESERVED_NAME = "age";
    private static final Set<String> TOP_FIELDS = fields("schema", "family", "groups", "entities");
    private static final Set<String> ENTITY_FIELDS = fields("dimensions", "baby");
    private static final Set<String> DIMENSION_FIELDS = fields("name", "values", "discover", "nbt", "exclude", "option");
    private static final Set<String> VALUE_FIELDS = fields("key", "nbt");

    /** The variant dimensions of one entity type. */
    public static final class Entity {
        public final String id;
        /** In catalog order; may be empty. */
        public final List<Dimension> dimensions;
        /** SNBT compound that makes the entity a baby, or null when the type has no baby. */
        public final String baby;

        Entity(String id, List<Dimension> dimensions, String baby) {
            this.id = id;
            this.dimensions = Collections.unmodifiableList(new ArrayList<Dimension>(dimensions));
            this.baby = baby;
        }
    }

    /** One dimension: either listed {@link #values} or a {@link #discover} source with its template. */
    public static final class Dimension {
        public final String name;
        /** The listed values in catalog order, or null for a {@code discover} dimension. */
        public final List<Value> values;
        /** The source name for {@link VariantValueSource}, or null for a {@code values} dimension. */
        public final String discover;
        /** The template holding {@link #VALUE}, or null for a {@code values} dimension. */
        public final String nbt;
        /** Raw discovered values to skip; empty for a {@code values} dimension. */
        public final List<String> exclude;
        /** One of {@link #OPTIONS}, or null: the dimension is always used. */
        public final String option;

        Dimension(String name, List<Value> values, String discover, String nbt, List<String> exclude, String option) {
            this.name = name;
            this.values = values == null ? null : Collections.unmodifiableList(new ArrayList<Value>(values));
            this.discover = discover;
            this.nbt = nbt;
            this.exclude = Collections.unmodifiableList(new ArrayList<String>(exclude));
            this.option = option;
        }
    }

    /** One listed value of a dimension. */
    public static final class Value {
        /** {@code [a-z0-9_-]+}. */
        public final String key;
        /** SNBT compound. */
        public final String nbt;

        Value(String key, String nbt) {
            this.key = key;
            this.nbt = nbt;
        }
    }

    private final String family;
    private final Map<String, String> groups;
    private final Map<String, Entity> entities;

    private EntityCatalog(String family, Map<String, String> groups, Map<String, Entity> entities) {
        this.family = family;
        this.groups = Collections.unmodifiableMap(groups);
        this.entities = Collections.unmodifiableMap(entities);
    }

    /**
     * Reads and validates a catalog. The stream is read to its end and not closed.
     *
     * @throws IOException when the stream cannot be read
     * @throws IllegalArgumentException with the path of the first broken rule
     */
    public static EntityCatalog load(InputStream json) throws IOException {
        if (json == null) {
            throw new IOException("no catalog stream (missing resource?)");
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        for (int n = json.read(buffer); n >= 0; n = json.read(buffer)) {
            bytes.write(buffer, 0, n);
        }
        return parse(new String(bytes.toByteArray(), UTF_8));
    }

    /**
     * Reads and validates a catalog from its text.
     *
     * @throws IllegalArgumentException with the path of the first broken rule
     */
    public static EntityCatalog parse(String text) {
        JsonElement root;
        try {
            root = MessageCodec.parseJson(text);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("$: " + e.getMessage(), e);
        }
        JsonObject top = object(root, "$");
        onlyFields(top, TOP_FIELDS, "");
        String schema = string(top.get("schema"), "schema");
        if (!SCHEMA.equals(schema)) {
            throw new IllegalArgumentException("schema: \"" + schema + "\", expected \"" + SCHEMA + "\"");
        }
        String family = string(top.get("family"), "family");
        Map<String, String> groups = new LinkedHashMap<String, String>();
        for (Map.Entry<String, JsonElement> entry : object(top.get("groups"), "groups").entrySet()) {
            String at = "groups" + member(entry.getKey());
            gameId(entry.getKey(), at);
            String group = string(entry.getValue(), at);
            if (!Protocol.ENTITY_GROUPS.contains(group)) {
                throw new IllegalArgumentException(at + ": \"" + group + "\" is not one of " + Protocol.ENTITY_GROUPS);
            }
            groups.put(entry.getKey(), group);
        }
        Map<String, Entity> entities = new LinkedHashMap<String, Entity>();
        for (Map.Entry<String, JsonElement> entry : object(top.get("entities"), "entities").entrySet()) {
            String at = "entities" + member(entry.getKey());
            gameId(entry.getKey(), at);
            entities.put(entry.getKey(), readEntity(entry.getKey(), entry.getValue(), at));
        }
        return new EntityCatalog(family, groups, entities);
    }

    /** The {@code family} field. */
    public String family() {
        return family;
    }

    /** The explicit group of an identifier, or null when the table does not list it. */
    public String group(String id) {
        return groups.get(id);
    }

    /** The explicit group table, in file order. */
    public Map<String, String> groups() {
        return groups;
    }

    /** The variant dimensions of a type, or null when the catalog does not list it. */
    public Entity entity(String id) {
        return entities.get(id);
    }

    /** Every listed type, in file order. */
    public Map<String, Entity> entities() {
        return entities;
    }

    // ---- reading ----------------------------------------------------------------------------

    private static Entity readEntity(String id, JsonElement element, String at) {
        JsonObject json = object(element, at);
        onlyFields(json, ENTITY_FIELDS, at);
        List<Dimension> dimensions = new ArrayList<Dimension>();
        JsonElement listed = json.get("dimensions");
        if (listed != null) {
            JsonArray array = array(listed, at + ".dimensions");
            Set<String> names = new HashSet<String>();
            for (int i = 0; i < array.size(); i++) {
                String where = at + ".dimensions[" + i + "]";
                Dimension dimension = readDimension(array.get(i), where);
                if (!names.add(dimension.name)) {
                    throw new IllegalArgumentException(where + ".name: \"" + dimension.name + "\" is used twice");
                }
                dimensions.add(dimension);
            }
        }
        String baby = null;
        if (json.has("baby")) {
            baby = compound(json.get("baby"), at + ".baby");
        }
        return new Entity(id, dimensions, baby);
    }

    private static Dimension readDimension(JsonElement element, String at) {
        JsonObject json = object(element, at);
        onlyFields(json, DIMENSION_FIELDS, at);
        String name = string(json.get("name"), at + ".name");
        if (!DIMENSION_NAME.matcher(name).matches()) {
            throw new IllegalArgumentException(at + ".name: \"" + name + "\" must match " + DIMENSION_NAME.pattern());
        }
        if (RESERVED_NAME.equals(name)) {
            throw new IllegalArgumentException(at + ".name: \"" + RESERVED_NAME + "\" is reserved for babies");
        }
        String option = null;
        if (json.has("option")) {
            option = string(json.get("option"), at + ".option");
            if (!OPTIONS.contains(option)) {
                throw new IllegalArgumentException(at + ".option: \"" + option + "\" is not one of " + OPTIONS);
            }
        }
        boolean hasValues = json.has("values");
        boolean hasDiscover = json.has("discover");
        if (hasValues == hasDiscover) {
            throw new IllegalArgumentException(at + ": needs exactly one of values and discover");
        }
        if (hasValues) {
            if (json.has("nbt")) {
                throw new IllegalArgumentException(at + ".nbt: only a discover dimension has a template");
            }
            if (json.has("exclude")) {
                throw new IllegalArgumentException(at + ".exclude: only a discover dimension excludes values");
            }
            JsonArray array = array(json.get("values"), at + ".values");
            if (array.size() == 0) {
                throw new IllegalArgumentException(at + ".values: must not be empty");
            }
            List<Value> values = new ArrayList<Value>();
            Set<String> keys = new HashSet<String>();
            for (int i = 0; i < array.size(); i++) {
                String where = at + ".values[" + i + "]";
                JsonObject value = object(array.get(i), where);
                onlyFields(value, VALUE_FIELDS, where);
                String key = string(value.get("key"), where + ".key");
                if (!VALUE_KEY.matcher(key).matches()) {
                    throw new IllegalArgumentException(where + ".key: \"" + key + "\" must match "
                            + VALUE_KEY.pattern());
                }
                if (!keys.add(key)) {
                    throw new IllegalArgumentException(where + ".key: \"" + key + "\" is used twice");
                }
                values.add(new Value(key, compound(value.get("nbt"), where + ".nbt")));
            }
            return new Dimension(name, values, null, null, Collections.<String>emptyList(), option);
        }
        String discover = string(json.get("discover"), at + ".discover");
        String nbt = compound(json.get("nbt"), at + ".nbt");
        if (!nbt.contains(VALUE)) {
            throw new IllegalArgumentException(at + ".nbt: the template must hold " + VALUE);
        }
        List<String> exclude = new ArrayList<String>();
        if (json.has("exclude")) {
            JsonArray array = array(json.get("exclude"), at + ".exclude");
            Set<String> seen = new LinkedHashSet<String>();
            for (int i = 0; i < array.size(); i++) {
                String where = at + ".exclude[" + i + "]";
                String value = string(array.get(i), where);
                if (!seen.add(value)) {
                    throw new IllegalArgumentException(where + ": \"" + value + "\" is listed twice");
                }
                exclude.add(value);
            }
        }
        return new Dimension(name, null, discover, nbt, exclude, option);
    }

    // ---- helpers ----------------------------------------------------------------------------

    private static Set<String> fields(String... names) {
        return Collections.unmodifiableSet(new HashSet<String>(Arrays.asList(names)));
    }

    /** {@code ["<key>"]}, the path of an object member. */
    private static String member(String key) {
        return "[\"" + key.replace("\\", "\\\\").replace("\"", "\\\"") + "\"]";
    }

    private static void gameId(String id, String at) {
        if (!Protocol.GAME_ID.matcher(id).matches()) {
            throw new IllegalArgumentException(at + ": \"" + id + "\" is not a namespaced identifier");
        }
    }

    private static JsonObject object(JsonElement element, String at) {
        if (element == null) {
            throw new IllegalArgumentException(at + ": is required");
        }
        if (!element.isJsonObject()) {
            throw new IllegalArgumentException(at + ": must be an object");
        }
        return element.getAsJsonObject();
    }

    private static JsonArray array(JsonElement element, String at) {
        if (element == null || !element.isJsonArray()) {
            throw new IllegalArgumentException(at + ": must be an array");
        }
        return element.getAsJsonArray();
    }

    private static String string(JsonElement element, String at) {
        if (element == null) {
            throw new IllegalArgumentException(at + ": is required");
        }
        if (!element.isJsonPrimitive() || !element.getAsJsonPrimitive().isString()
                || element.getAsString().isEmpty()) {
            throw new IllegalArgumentException(at + ": must be a non-empty string");
        }
        return element.getAsString();
    }

    /** A non-empty SNBT compound: braces around something once trimmed. */
    private static String compound(JsonElement element, String at) {
        String text = string(element, at);
        String trimmed = text.trim();
        if (trimmed.length() < 3 || trimmed.charAt(0) != '{' || trimmed.charAt(trimmed.length() - 1) != '}'
                || trimmed.substring(1, trimmed.length() - 1).trim().isEmpty()) {
            throw new IllegalArgumentException(at + ": \"" + text + "\" is not a non-empty SNBT compound");
        }
        return text;
    }

    private static void onlyFields(JsonObject json, Set<String> allowed, String at) {
        for (Map.Entry<String, JsonElement> entry : json.entrySet()) {
            if (!allowed.contains(entry.getKey())) {
                String path = at.isEmpty() ? entry.getKey() : at + "." + entry.getKey();
                throw new IllegalArgumentException(path + ": unknown field");
            }
        }
    }
}
