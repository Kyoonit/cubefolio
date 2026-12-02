package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

/**
 * Strict JSON reader (RFC 8259, exactly what JavaScript's JSON.parse accepts) that builds Gson trees.
 *
 * <p>Gson's own reader is not used: even in strict mode it accepts what JSON.parse refuses
 * (capitalised literals, {@code \'}, raw control characters in strings, a byte order mark), and those
 * leniencies change between the Gson versions shipped by Minecraft (2.2.4 since 1.8, newer later).
 * Numbers are read as JavaScript does, into a double.
 */
final class StrictJson {
    /** Thrown when the text is not strict JSON. */
    static final class MalformedJsonException extends Exception {
        private static final long serialVersionUID = 1L;

        MalformedJsonException(String message) {
            super(message);
        }
    }

    private final String text;
    private final int maxDepth;
    private int pos;

    private StrictJson(String text, int maxDepth) {
        this.text = text;
        this.maxDepth = maxDepth;
    }

    /** Parses one JSON value surrounded by optional whitespace. */
    static JsonElement parse(String text, int maxDepth) throws MalformedJsonException {
        StrictJson reader = new StrictJson(text, maxDepth);
        reader.skipWhitespace();
        JsonElement value = reader.value(1);
        reader.skipWhitespace();
        if (reader.pos != text.length()) {
            throw reader.error("unexpected content after the value");
        }
        return value;
    }

    private MalformedJsonException error(String message) {
        return new MalformedJsonException(message + " at offset " + pos);
    }

    private void skipWhitespace() {
        while (pos < text.length()) {
            char c = text.charAt(pos);
            if (c != ' ' && c != '\t' && c != '\n' && c != '\r') {
                return;
            }
            pos++;
        }
    }

    private char peek() throws MalformedJsonException {
        if (pos >= text.length()) {
            throw error("unexpected end of text");
        }
        return text.charAt(pos);
    }

    private void expect(char c) throws MalformedJsonException {
        if (peek() != c) {
            throw error("expected '" + c + "'");
        }
        pos++;
    }

    private JsonElement value(int depth) throws MalformedJsonException {
        char c = peek();
        switch (c) {
            case '{':
                return object(depth);
            case '[':
                return array(depth);
            case '"':
                return new JsonPrimitive(string());
            case 't':
                literal("true");
                return new JsonPrimitive(Boolean.TRUE);
            case 'f':
                literal("false");
                return new JsonPrimitive(Boolean.FALSE);
            case 'n':
                literal("null");
                return JsonNull.INSTANCE;
            default:
                if (c == '-' || (c >= '0' && c <= '9')) {
                    return new JsonPrimitive(number());
                }
                throw error("unexpected character");
        }
    }

    private void enter(int depth) throws MalformedJsonException {
        if (depth > maxDepth) {
            throw error("nested deeper than " + maxDepth);
        }
        pos++;
        skipWhitespace();
    }

    private JsonObject object(int depth) throws MalformedJsonException {
        enter(depth);
        JsonObject object = new JsonObject();
        if (peek() == '}') {
            pos++;
            return object;
        }
        while (true) {
            if (peek() != '"') {
                throw error("expected a field name");
            }
            String name = string();
            skipWhitespace();
            expect(':');
            skipWhitespace();
            // As in JSON.parse, a repeated name keeps its first position and its last value.
            object.add(name, value(depth + 1));
            skipWhitespace();
            if (peek() == ',') {
                pos++;
                skipWhitespace();
            } else {
                expect('}');
                return object;
            }
        }
    }

    private JsonArray array(int depth) throws MalformedJsonException {
        enter(depth);
        JsonArray array = new JsonArray();
        if (peek() == ']') {
            pos++;
            return array;
        }
        while (true) {
            array.add(value(depth + 1));
            skipWhitespace();
            if (peek() == ',') {
                pos++;
                skipWhitespace();
            } else {
                expect(']');
                return array;
            }
        }
    }

    private void literal(String word) throws MalformedJsonException {
        if (!text.startsWith(word, pos)) {
            throw error("expected " + word);
        }
        pos += word.length();
    }

    private String string() throws MalformedJsonException {
        pos++; // opening quote
        StringBuilder out = new StringBuilder();
        while (true) {
            char c = peek();
            pos++;
            if (c == '"') {
                return out.toString();
            }
            if (c < 0x20) {
                pos--;
                throw error("control character in a string");
            }
            if (c != '\\') {
                out.append(c);
                continue;
            }
            char escape = peek();
            pos++;
            switch (escape) {
                case '"':
                case '\\':
                case '/':
                    out.append(escape);
                    break;
                case 'b':
                    out.append('\b');
                    break;
                case 'f':
                    out.append('\f');
                    break;
                case 'n':
                    out.append('\n');
                    break;
                case 'r':
                    out.append('\r');
                    break;
                case 't':
                    out.append('\t');
                    break;
                case 'u':
                    out.append(unicodeEscape());
                    break;
                default:
                    pos--;
                    throw error("invalid escape sequence");
            }
        }
    }

    private char unicodeEscape() throws MalformedJsonException {
        int value = 0;
        for (int i = 0; i < 4; i++) {
            int digit = Character.digit(peek(), 16);
            // Character.digit also accepts non-ASCII digits: JSON allows only [0-9a-fA-F].
            if (digit < 0 || text.charAt(pos) > 'f') {
                throw error("invalid \\u escape");
            }
            value = value * 16 + digit;
            pos++;
        }
        return (char) value;
    }

    private Double number() throws MalformedJsonException {
        int start = pos;
        if (peek() == '-') {
            pos++;
        }
        if (peek() == '0') {
            pos++;
        } else {
            digits();
        }
        if (pos < text.length() && text.charAt(pos) == '.') {
            pos++;
            digits();
        }
        if (pos < text.length() && (text.charAt(pos) == 'e' || text.charAt(pos) == 'E')) {
            pos++;
            if (peek() == '+' || peek() == '-') {
                pos++;
            }
            digits();
        }
        // Same rounding as JavaScript: the nearest double (infinite when out of range).
        return Double.valueOf(text.substring(start, pos));
    }

    private void digits() throws MalformedJsonException {
        char c = peek();
        if (c < '0' || c > '9') {
            throw error("expected a digit");
        }
        while (pos < text.length() && text.charAt(pos) >= '0' && text.charAt(pos) <= '9') {
            pos++;
        }
    }
}
