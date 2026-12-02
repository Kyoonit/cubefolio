package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Typed reads of a JSON object, with the same rules as the zod schemas of @mas/contracts: a field is
 * required unless said otherwise, integers are JavaScript safe integers, unknown fields are ignored.
 */
final class Fields {
    /** Thrown when a field is missing or does not match its rule; the message names the field. */
    static final class InvalidFieldException extends Exception {
        private static final long serialVersionUID = 1L;

        InvalidFieldException(String path, String problem) {
            super(path + ": " + problem);
        }
    }

    /** Number.MAX_SAFE_INTEGER: zod's z.int() accepts only safe integers. */
    static final double MAX_SAFE_INTEGER = 9007199254740991.0;

    private static final Pattern SNAKE_CASE = Pattern.compile("[a-z][a-z0-9_]*");

    private final JsonObject object;
    private final String path;

    Fields(JsonObject object, String path) {
        this.object = object;
        this.path = path;
    }

    private String at(String key) {
        return path.isEmpty() ? key : path + "." + key;
    }

    private JsonElement required(String key) throws InvalidFieldException {
        JsonElement value = object.get(key);
        if (value == null) {
            throw new InvalidFieldException(at(key), "required");
        }
        return value;
    }

    static boolean isString(JsonElement value) {
        return value.isJsonPrimitive() && value.getAsJsonPrimitive().isString();
    }

    /** Absent or null: null; otherwise an object (zod's {@code .nullable().optional()}). */
    Fields optionalObject(String key) throws InvalidFieldException {
        if (!object.has(key) || object.get(key).isJsonNull()) {
            return null;
        }
        return object(key);
    }

    Fields object(String key) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!value.isJsonObject()) {
            throw new InvalidFieldException(at(key), "expected an object");
        }
        return new Fields(value.getAsJsonObject(), at(key));
    }

    String string(String key) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!isString(value)) {
            throw new InvalidFieldException(at(key), "expected a string");
        }
        return value.getAsString();
    }

    String nonEmpty(String key) throws InvalidFieldException {
        String value = string(key);
        if (value.isEmpty()) {
            throw new InvalidFieldException(at(key), "must not be empty");
        }
        return value;
    }

    /** A string of 1 to maxLength UTF-16 code units. */
    String bounded(String key, int maxLength) throws InvalidFieldException {
        String value = nonEmpty(key);
        if (value.length() > maxLength) {
            throw new InvalidFieldException(at(key), "longer than " + maxLength);
        }
        return value;
    }

    /** Present, and either null or a string of 1 to maxLength code units. */
    String nullableBounded(String key, int maxLength) throws InvalidFieldException {
        if (required(key).isJsonNull()) {
            return null;
        }
        return bounded(key, maxLength);
    }

    String oneOf(String key, List<String> allowed) throws InvalidFieldException {
        String value = string(key);
        if (!allowed.contains(value)) {
            throw new InvalidFieldException(at(key), "expected one of " + allowed);
        }
        return value;
    }

    String snakeCase(String key) throws InvalidFieldException {
        String value = string(key);
        if (!SNAKE_CASE.matcher(value).matches()) {
            throw new InvalidFieldException(at(key), "expected a snake_case code");
        }
        return value;
    }

    boolean bool(String key) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isBoolean()) {
            throw new InvalidFieldException(at(key), "expected a boolean");
        }
        return value.getAsBoolean();
    }

    long integer(String key, long min, long max) throws InvalidFieldException {
        return integerValue(required(key), at(key), min, max);
    }

    List<Long> integers(String key, long min, int minItems) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!value.isJsonArray()) {
            throw new InvalidFieldException(at(key), "expected an array");
        }
        JsonArray array = value.getAsJsonArray();
        if (array.size() < minItems) {
            throw new InvalidFieldException(at(key), "expected at least " + minItems + " item(s)");
        }
        List<Long> result = new ArrayList<Long>(array.size());
        for (int i = 0; i < array.size(); i++) {
            result.add(integerValue(array.get(i), at(key) + "[" + i + "]", min, Long.MAX_VALUE));
        }
        return Collections.unmodifiableList(result);
    }

    /** A list of at least minItems non-empty strings. */
    List<String> nonEmptyStrings(String key, int minItems) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!value.isJsonArray()) {
            throw new InvalidFieldException(at(key), "expected an array");
        }
        JsonArray array = value.getAsJsonArray();
        if (array.size() < minItems) {
            throw new InvalidFieldException(at(key), "expected at least " + minItems + " item(s)");
        }
        List<String> result = new ArrayList<String>(array.size());
        for (int i = 0; i < array.size(); i++) {
            JsonElement item = array.get(i);
            if (!isString(item)) {
                throw new InvalidFieldException(at(key) + "[" + i + "]", "expected a string");
            }
            if (item.getAsString().isEmpty()) {
                throw new InvalidFieldException(at(key) + "[" + i + "]", "must not be empty");
            }
            result.add(item.getAsString());
        }
        return Collections.unmodifiableList(result);
    }

    // ---- wave 03 ---------------------------------------------------------------------------------

    /** Present and JSON null (zod's z.null()). */
    void isNull(String key) throws InvalidFieldException {
        if (!required(key).isJsonNull()) {
            throw new InvalidFieldException(at(key), "expected null");
        }
    }

    /** Present, and either null or a safe integer in [min, max]. */
    Long nullableInteger(String key, long min, long max) throws InvalidFieldException {
        if (required(key).isJsonNull()) {
            return null;
        }
        return Long.valueOf(integer(key, min, max));
    }

    /** A finite number above zero (zod's z.number().positive()). */
    double positive(String key) throws InvalidFieldException {
        double number = number(key);
        if (!(number > 0)) {
            throw new InvalidFieldException(at(key), "must be positive");
        }
        return number;
    }

    /** A string of at most maxLength code units that fully matches pattern (a JavaScript /^…$/ regex). */
    String matching(String key, Pattern pattern, int maxLength) throws InvalidFieldException {
        return matchingValue(required(key), at(key), pattern, maxLength);
    }

    /** Present, and either null or a string accepted by {@link #matching}. */
    String nullableMatching(String key, Pattern pattern, int maxLength) throws InvalidFieldException {
        if (required(key).isJsonNull()) {
            return null;
        }
        return matching(key, pattern, maxLength);
    }

    /** Present, and either null or a string (possibly empty). */
    String nullableString(String key) throws InvalidFieldException {
        if (required(key).isJsonNull()) {
            return null;
        }
        return string(key);
    }

    /** A JSON number: always finite once parsed, as zod's z.number() requires. */
    double number(String key) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
            throw new InvalidFieldException(at(key), "expected a number");
        }
        double number = value.getAsDouble();
        if (Double.isInfinite(number) || Double.isNaN(number)) {
            throw new InvalidFieldException(at(key), "expected a finite number");
        }
        return number;
    }

    /** A number equal to one of allowed (zod's union of literals). */
    long numberOneOf(String key, long... allowed) throws InvalidFieldException {
        double number = number(key);
        for (long candidate : allowed) {
            if (number == candidate) {
                return candidate;
            }
        }
        throw new InvalidFieldException(at(key), "expected one of " + java.util.Arrays.toString(allowed));
    }

    /** Present and either null or an object. */
    Fields nullableObject(String key) throws InvalidFieldException {
        if (required(key).isJsonNull()) {
            return null;
        }
        return object(key);
    }

    /** A JSON object, returned as it is (zod's z.record(z.string(), z.unknown())). */
    JsonObject anyObject(String key) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!value.isJsonObject()) {
            throw new InvalidFieldException(at(key), "expected an object");
        }
        return value.getAsJsonObject();
    }

    /** An array of minItems to maxItems objects. */
    List<Fields> objects(String key, int minItems, int maxItems) throws InvalidFieldException {
        JsonArray array = array(key, minItems, maxItems);
        List<Fields> result = new ArrayList<Fields>(array.size());
        for (int i = 0; i < array.size(); i++) {
            JsonElement item = array.get(i);
            if (!item.isJsonObject()) {
                throw new InvalidFieldException(at(key) + "[" + i + "]", "expected an object");
            }
            result.add(new Fields(item.getAsJsonObject(), at(key) + "[" + i + "]"));
        }
        return result;
    }

    /** An array of at least minItems strings, each one of allowed (duplicates allowed, as in zod). */
    List<String> oneOfEach(String key, List<String> allowed, int minItems) throws InvalidFieldException {
        JsonArray array = array(key, minItems, Integer.MAX_VALUE);
        List<String> result = new ArrayList<String>(array.size());
        for (int i = 0; i < array.size(); i++) {
            JsonElement item = array.get(i);
            if (!isString(item) || !allowed.contains(item.getAsString())) {
                throw new InvalidFieldException(at(key) + "[" + i + "]", "expected one of " + allowed);
            }
            result.add(item.getAsString());
        }
        return Collections.unmodifiableList(result);
    }

    /** An array of strings, each accepted by {@link #matching}. */
    List<String> matchingEach(String key, Pattern pattern, int maxLength) throws InvalidFieldException {
        JsonArray array = array(key, 0, Integer.MAX_VALUE);
        List<String> result = new ArrayList<String>(array.size());
        for (int i = 0; i < array.size(); i++) {
            result.add(matchingValue(array.get(i), at(key) + "[" + i + "]", pattern, maxLength));
        }
        return Collections.unmodifiableList(result);
    }

    /**
     * An object whose values are strings, finite numbers or booleans (and null when allowNull), in
     * the order of the line. Numbers are returned as Double, as the line gave them.
     */
    java.util.Map<String, Object> primitives(String key, boolean allowNull) throws InvalidFieldException {
        JsonObject object = anyObject(key);
        java.util.Map<String, Object> result = new java.util.LinkedHashMap<String, Object>();
        for (java.util.Map.Entry<String, JsonElement> entry : object.entrySet()) {
            JsonElement value = entry.getValue();
            String path = at(key) + "." + entry.getKey();
            if (value.isJsonNull() && allowNull) {
                result.put(entry.getKey(), null);
            } else if (value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()) {
                result.put(entry.getKey(), value.getAsString());
            } else if (value.isJsonPrimitive() && value.getAsJsonPrimitive().isBoolean()) {
                result.put(entry.getKey(), Boolean.valueOf(value.getAsBoolean()));
            } else if (value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber()) {
                double number = value.getAsDouble();
                if (Double.isInfinite(number) || Double.isNaN(number)) {
                    throw new InvalidFieldException(path, "expected a finite number");
                }
                result.put(entry.getKey(), Double.valueOf(number));
            } else {
                throw new InvalidFieldException(path, allowNull ? "expected a string, a number, a boolean or null"
                        : "expected a string, a number or a boolean");
            }
        }
        return result;
    }

    /** An object whose values are all non-empty strings, in the order of the line. */
    java.util.Map<String, String> nonEmptyStringValues(String key) throws InvalidFieldException {
        JsonObject object = anyObject(key);
        java.util.Map<String, String> result = new java.util.LinkedHashMap<String, String>();
        for (java.util.Map.Entry<String, JsonElement> entry : object.entrySet()) {
            JsonElement value = entry.getValue();
            String path = at(key) + "." + entry.getKey();
            if (!isString(value)) {
                throw new InvalidFieldException(path, "expected a string");
            }
            if (value.getAsString().isEmpty()) {
                throw new InvalidFieldException(path, "must not be empty");
            }
            result.put(entry.getKey(), value.getAsString());
        }
        return result;
    }

    private JsonArray array(String key, int minItems, int maxItems) throws InvalidFieldException {
        JsonElement value = required(key);
        if (!value.isJsonArray()) {
            throw new InvalidFieldException(at(key), "expected an array");
        }
        JsonArray array = value.getAsJsonArray();
        if (array.size() < minItems) {
            throw new InvalidFieldException(at(key), "expected at least " + minItems + " item(s)");
        }
        if (array.size() > maxItems) {
            throw new InvalidFieldException(at(key), "expected at most " + maxItems + " item(s)");
        }
        return array;
    }

    private static String matchingValue(JsonElement value, String path, Pattern pattern, int maxLength)
            throws InvalidFieldException {
        if (!isString(value)) {
            throw new InvalidFieldException(path, "expected a string");
        }
        String text = value.getAsString();
        if (text.length() > maxLength) {
            throw new InvalidFieldException(path, "longer than " + maxLength);
        }
        if (!pattern.matcher(text).matches()) {
            throw new InvalidFieldException(path, "does not match " + pattern.pattern());
        }
        return text;
    }

    /** A safe integer in [min, max], as Number.isSafeInteger and zod's z.int() see it. */
    static long integerValue(JsonElement value, String path, long min, long max) throws InvalidFieldException {
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
            throw new InvalidFieldException(path, "expected an integer");
        }
        double number = value.getAsDouble();
        if (Double.isInfinite(number) || number != Math.floor(number) || Math.abs(number) > MAX_SAFE_INTEGER) {
            throw new InvalidFieldException(path, "expected a safe integer");
        }
        long result = (long) number;
        if (result < min || result > max) {
            throw new InvalidFieldException(path, "out of range [" + min + ", " + max + "]");
        }
        return result;
    }
}
