package io.github.kyoonit.mas.catalog;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.nio.charset.Charset;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * One text per JSON value, whatever the order of its keys or the Java type of its numbers: object
 * keys sorted by {@link String#compareTo}, no whitespace; a number that is an integer of magnitude at
 * most 2^53 is written without a fraction ({@code 14}, whether it came as Integer 14 or Double 14.0),
 * any other number with {@link Double#toString}; strings escaped with {@code \" \\ \b \f \n \r \t}
 * and {@code \\u00XX} for the other control characters, everything else as is.
 *
 * <p>Used to recognise two occurrences of the same element (catalog.EntryMerger) and for the
 * fingerprint suffix of variant keys (catalog.VariantKeys).
 */
public final class CanonicalJson {
    private static final Charset UTF_8 = Charset.forName("UTF-8");
    private static final char[] HEX = "0123456789abcdef".toCharArray();
    private static final double MAX_EXACT_INTEGER = 9007199254740992.0;

    private CanonicalJson() {
    }

    /** The canonical text of {@code value}. */
    public static String of(JsonElement value) {
        StringBuilder out = new StringBuilder();
        write(value, out);
        return out.toString();
    }

    /** Lower-case hexadecimal SHA-256 of the UTF-8 bytes of {@code text}. */
    public static String sha256Hex(String text) {
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required by the Java platform", e);
        }
        byte[] digest = sha.digest(text.getBytes(UTF_8));
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(HEX[(b >> 4) & 15]).append(HEX[b & 15]);
        }
        return sb.toString();
    }

    /** {@code value} as {@link #of} writes a number, or null when it is not an integer. */
    static String integerText(double value) {
        if (value == Math.floor(value) && !Double.isInfinite(value) && Math.abs(value) <= MAX_EXACT_INTEGER) {
            return Long.toString((long) value);
        }
        return null;
    }

    private static void write(JsonElement value, StringBuilder out) {
        if (value == null || value.isJsonNull()) {
            out.append("null");
        } else if (value.isJsonObject()) {
            JsonObject object = value.getAsJsonObject();
            List<String> keys = new ArrayList<String>();
            for (Map.Entry<String, JsonElement> entry : object.entrySet()) {
                keys.add(entry.getKey());
            }
            Collections.sort(keys);
            out.append('{');
            for (int i = 0; i < keys.size(); i++) {
                if (i > 0) {
                    out.append(',');
                }
                string(keys.get(i), out);
                out.append(':');
                write(object.get(keys.get(i)), out);
            }
            out.append('}');
        } else if (value.isJsonArray()) {
            JsonArray array = value.getAsJsonArray();
            out.append('[');
            for (int i = 0; i < array.size(); i++) {
                if (i > 0) {
                    out.append(',');
                }
                write(array.get(i), out);
            }
            out.append(']');
        } else {
            JsonPrimitive primitive = value.getAsJsonPrimitive();
            if (primitive.isBoolean()) {
                out.append(primitive.getAsBoolean() ? "true" : "false");
            } else if (primitive.isNumber()) {
                double number = primitive.getAsDouble();
                String integer = integerText(number);
                out.append(integer != null ? integer : Double.toString(number));
            } else {
                string(primitive.getAsString(), out);
            }
        }
    }

    private static void string(String text, StringBuilder out) {
        out.append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            switch (c) {
                case '"':
                    out.append("\\\"");
                    break;
                case '\\':
                    out.append("\\\\");
                    break;
                case '\b':
                    out.append("\\b");
                    break;
                case '\f':
                    out.append("\\f");
                    break;
                case '\n':
                    out.append("\\n");
                    break;
                case '\r':
                    out.append("\\r");
                    break;
                case '\t':
                    out.append("\\t");
                    break;
                default:
                    if (c < 0x20) {
                        out.append("\\u00").append(HEX[(c >> 4) & 15]).append(HEX[c & 15]);
                    } else {
                        out.append(c);
                    }
            }
        }
        out.append('"');
    }
}
