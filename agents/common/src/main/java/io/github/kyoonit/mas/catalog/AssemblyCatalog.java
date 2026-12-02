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
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The assemblies drawn together for block views ({@code catalog/assemblies.json} in the agent jar,
 * schema {@code mas-assemblies/1}). How an adapter turns them into entries: {@link Assembly}.
 *
 * <pre>
 * { "schema": "mas-assemblies/1",
 *   "assemblies": [
 *     { "name": "door", "match": "door", "description": "…",
 *       "parts": [ { "offset": [0, 0, 0], "state": { "half": "lower" } }, … ],
 *       "variants": [ { "key": "closed", "state": { "open": "false" } }, … ] },
 *     { "name": "crop", "match": "crop", "parts": [ { "offset": [0, 0, 0], "state": {} } ],
 *       "variantsFrom": { "property": "age", "key": "stage-{value}" } } ] }
 * </pre>
 *
 * The file is checked strictly when loaded: unknown fields, a name used twice, both {@code variants}
 * and {@code variantsFrom}, a variant key used twice or invalid, an offset that is not three integers
 * or a state value that is not a string are errors.
 */
public final class AssemblyCatalog {
    /** Path of the catalog inside the agent jar. */
    public static final String RESOURCE = "/catalog/assemblies.json";
    public static final String SCHEMA = "mas-assemblies/1";

    private static final Charset UTF_8 = Charset.forName("UTF-8");
    private static final Pattern NAME = Pattern.compile("[a-z][a-z0-9_]*");
    private static final Set<String> TOP_FIELDS = new HashSet<String>(Arrays.asList("schema", "assemblies"));
    private static final Set<String> ASSEMBLY_FIELDS = new HashSet<String>(
            Arrays.asList("name", "match", "description", "parts", "variants", "variantsFrom"));
    private static final Set<String> PART_FIELDS = new HashSet<String>(Arrays.asList("offset", "state"));
    private static final Set<String> VARIANT_FIELDS = new HashSet<String>(Arrays.asList("key", "state"));
    private static final Set<String> FROM_FIELDS = new HashSet<String>(Arrays.asList("property", "key"));

    private final List<Assembly> assemblies;

    private AssemblyCatalog(List<Assembly> assemblies) {
        this.assemblies = Collections.unmodifiableList(new ArrayList<Assembly>(assemblies));
    }

    /**
     * Reads {@value #RESOURCE} from the agent jar.
     *
     * @throws IllegalStateException when the file is missing or invalid
     */
    public static AssemblyCatalog load() {
        InputStream in = AssemblyCatalog.class.getResourceAsStream(RESOURCE);
        if (in == null) {
            throw new IllegalStateException("the agent jar lacks " + RESOURCE);
        }
        String text;
        try {
            try {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) {
                    bytes.write(buffer, 0, n);
                }
                text = new String(bytes.toByteArray(), UTF_8);
            } finally {
                in.close();
            }
        } catch (IOException e) {
            throw new IllegalStateException("cannot read " + RESOURCE + ": " + e, e);
        }
        return parse(text, RESOURCE);
    }

    /**
     * Reads a catalog from its text.
     *
     * @throws IllegalStateException when it is not a valid catalog; the message names the field
     */
    static AssemblyCatalog parse(String text, String source) {
        try {
            JsonElement root = MessageCodec.parseJson(text);
            return new AssemblyCatalog(readCatalog(root));
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("invalid assembly catalog " + source + ": " + e.getMessage(), e);
        }
    }

    /** Every assembly, in the order of the file: the first whose predicate matches a block wins. */
    public List<Assembly> assemblies() {
        return assemblies;
    }

    /** The assembly of that name, or null. */
    public Assembly assembly(String name) {
        for (Assembly assembly : assemblies) {
            if (assembly.name.equals(name)) {
                return assembly;
            }
        }
        return null;
    }

    // ---- reading ----------------------------------------------------------------------------

    private static List<Assembly> readCatalog(JsonElement root) {
        JsonObject top = object(root, "the catalog");
        onlyFields(top, TOP_FIELDS, "the catalog");
        String schema = string(top, "schema", "the catalog");
        if (!SCHEMA.equals(schema)) {
            throw new IllegalArgumentException("schema is \"" + schema + "\", expected \"" + SCHEMA + "\"");
        }
        JsonArray array = array(top, "assemblies", "the catalog");
        if (array.size() == 0) {
            throw new IllegalArgumentException("assemblies is empty");
        }
        List<Assembly> result = new ArrayList<Assembly>();
        Set<String> names = new HashSet<String>();
        for (int i = 0; i < array.size(); i++) {
            Assembly assembly = readAssembly(array.get(i), "assemblies[" + i + "]");
            if (!names.add(assembly.name)) {
                throw new IllegalArgumentException("assembly name \"" + assembly.name + "\" is used twice");
            }
            result.add(assembly);
        }
        return result;
    }

    private static Assembly readAssembly(JsonElement element, String where) {
        JsonObject json = object(element, where);
        onlyFields(json, ASSEMBLY_FIELDS, where);
        String name = name(json, "name", where);
        String match = name(json, "match", where);
        String description = json.has("description") ? string(json, "description", where) : null;
        JsonArray partArray = array(json, "parts", where);
        if (partArray.size() == 0) {
            throw new IllegalArgumentException(where + ".parts is empty");
        }
        List<Assembly.Part> parts = new ArrayList<Assembly.Part>();
        for (int i = 0; i < partArray.size(); i++) {
            parts.add(readPart(partArray.get(i), where + ".parts[" + i + "]"));
        }
        if (json.has("variants") && json.has("variantsFrom")) {
            throw new IllegalArgumentException(where + " has both variants and variantsFrom");
        }
        List<Assembly.Variant> variants = new ArrayList<Assembly.Variant>();
        if (json.has("variants")) {
            JsonArray variantArray = array(json, "variants", where);
            Set<String> keys = new HashSet<String>();
            for (int i = 0; i < variantArray.size(); i++) {
                String at = where + ".variants[" + i + "]";
                JsonObject variant = object(variantArray.get(i), at);
                onlyFields(variant, VARIANT_FIELDS, at);
                String key = string(variant, "key", at);
                if (!Protocol.isVariantKey(key)) {
                    throw new IllegalArgumentException(at + ".key \"" + key + "\" is not a valid variant key");
                }
                if (!keys.add(key)) {
                    throw new IllegalArgumentException(at + ".key \"" + key + "\" is used twice");
                }
                variants.add(new Assembly.Variant(key, state(variant, at)));
            }
        }
        Assembly.VariantsFrom from = null;
        if (json.has("variantsFrom")) {
            String at = where + ".variantsFrom";
            JsonObject fromJson = object(json.get("variantsFrom"), at);
            onlyFields(fromJson, FROM_FIELDS, at);
            String property = name(fromJson, "property", at);
            String pattern = string(fromJson, "key", at);
            if (!pattern.contains(Assembly.VALUE)) {
                throw new IllegalArgumentException(at + ".key must contain " + Assembly.VALUE);
            }
            from = new Assembly.VariantsFrom(property, pattern);
            from.keyFor("0"); // the pattern itself must give valid keys
        }
        return new Assembly(name, match, parts, variants, from, description);
    }

    private static Assembly.Part readPart(JsonElement element, String where) {
        JsonObject json = object(element, where);
        onlyFields(json, PART_FIELDS, where);
        JsonArray offset = array(json, "offset", where);
        if (offset.size() != 3) {
            throw new IllegalArgumentException(where + ".offset must hold three integers");
        }
        int[] xyz = new int[3];
        for (int i = 0; i < 3; i++) {
            JsonElement value = offset.get(i);
            if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
                throw new IllegalArgumentException(where + ".offset[" + i + "] is not an integer");
            }
            double number = value.getAsDouble();
            if (number != Math.floor(number) || Math.abs(number) > 64) {
                throw new IllegalArgumentException(where + ".offset[" + i + "] is not an integer from -64 to 64");
            }
            xyz[i] = (int) number;
        }
        return new Assembly.Part(xyz[0], xyz[1], xyz[2], state(json, where));
    }

    private static Map<String, String> state(JsonObject json, String where) {
        JsonObject state = object(json.get("state"), where + ".state");
        Map<String, String> result = new LinkedHashMap<String, String>();
        for (Map.Entry<String, JsonElement> entry : state.entrySet()) {
            JsonElement value = entry.getValue();
            if (!NAME.matcher(entry.getKey()).matches()) {
                throw new IllegalArgumentException(where + ".state: \"" + entry.getKey() + "\" is not a property name");
            }
            if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString() || value.getAsString().isEmpty()) {
                throw new IllegalArgumentException(where + ".state." + entry.getKey() + " must be a non-empty string");
            }
            result.put(entry.getKey(), value.getAsString());
        }
        return result;
    }

    private static JsonObject object(JsonElement element, String where) {
        if (element == null || !element.isJsonObject()) {
            throw new IllegalArgumentException(where + " must be an object");
        }
        return element.getAsJsonObject();
    }

    private static JsonArray array(JsonObject json, String key, String where) {
        JsonElement value = json.get(key);
        if (value == null || !value.isJsonArray()) {
            throw new IllegalArgumentException(where + "." + key + " must be an array");
        }
        return value.getAsJsonArray();
    }

    private static String string(JsonObject json, String key, String where) {
        JsonElement value = json.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()
                || value.getAsString().isEmpty()) {
            throw new IllegalArgumentException(where + "." + key + " must be a non-empty string");
        }
        return value.getAsString();
    }

    private static String name(JsonObject json, String key, String where) {
        String value = string(json, key, where);
        if (!NAME.matcher(value).matches()) {
            throw new IllegalArgumentException(where + "." + key + " \"" + value + "\" must match " + NAME.pattern());
        }
        return value;
    }

    private static void onlyFields(JsonObject json, Set<String> allowed, String where) {
        for (Map.Entry<String, JsonElement> entry : json.entrySet()) {
            if (!allowed.contains(entry.getKey())) {
                throw new IllegalArgumentException(where + " has an unknown field \"" + entry.getKey() + "\"");
            }
        }
    }
}
