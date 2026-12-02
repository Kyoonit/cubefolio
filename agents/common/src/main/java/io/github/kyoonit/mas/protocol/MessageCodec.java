package io.github.kyoonit.mas.protocol;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;

/**
 * Encodes and decodes protocol lines. Mirrors decodeMessage and encodeMessage of
 * packages/contracts/src/agentProtocol.ts: both sides return the same verdict for every line of
 * tests/fixtures/protocol. Uses only the Gson API present in Gson 2.2.4 (Minecraft 1.8).
 */
public final class MessageCodec {
    /** Writes nulls ({@code "re": null} is required) and keeps characters such as '<' readable. */
    private static final Gson GSON = new GsonBuilder().serializeNulls().disableHtmlEscaping().create();

    private MessageCodec() {
    }

    /** Decodes one line (without its line feed). Never throws. */
    public static DecodeResult decode(String line) {
        if (line == null || utf8Length(line) > Protocol.MAX_LINE_BYTES) {
            return DecodeResult.refused(DecodeError.MALFORMED, "line longer than " + Protocol.MAX_LINE_BYTES + " bytes",
                    null);
        }
        JsonElement raw;
        try {
            raw = StrictJson.parse(line, Protocol.MAX_NESTING_DEPTH);
        } catch (StrictJson.MalformedJsonException e) {
            return DecodeResult.refused(DecodeError.MALFORMED, "not valid JSON: " + e.getMessage(), null);
        }
        if (!raw.isJsonObject()) {
            return DecodeResult.refused(DecodeError.MALFORMED, "a message must be a JSON object", null);
        }
        Fields envelope = new Fields(raw.getAsJsonObject(), "");
        String id = readableId(raw.getAsJsonObject());

        long v;
        String type;
        String messageId;
        String re;
        Fields body;
        try {
            v = envelope.integer("v", 1, Long.MAX_VALUE);
            type = envelope.nonEmpty("type");
            messageId = envelope.bounded("id", Protocol.MAX_MESSAGE_ID_LENGTH);
            re = envelope.nullableBounded("re", Protocol.MAX_MESSAGE_ID_LENGTH);
            body = envelope.object("body");
        } catch (Fields.InvalidFieldException e) {
            return DecodeResult.refused(DecodeError.INVALID_ENVELOPE, e.getMessage(), id);
        }
        if (!isSupported(v)) {
            return DecodeResult.refused(DecodeError.UNSUPPORTED_VERSION, "protocol version " + v, id);
        }
        if (!Protocol.MESSAGE_TYPES.contains(type)) {
            return DecodeResult.refused(DecodeError.UNKNOWN_TYPE, "unknown message type \"" + type + "\"", id);
        }
        try {
            return DecodeResult.accepted(new Message(v, messageId, re, readBody(type, body)));
        } catch (Fields.InvalidFieldException e) {
            return DecodeResult.refused(DecodeError.INVALID_BODY, "body." + e.getMessage(), id);
        }
    }

    /**
     * Encodes a message as one line (without its line feed).
     *
     * @throws IllegalArgumentException if the message is invalid, in an unsupported version, or too long
     */
    public static String encode(Message message) {
        JsonObject json = new JsonObject();
        json.addProperty("v", message.v());
        json.addProperty("type", message.type());
        json.addProperty("id", message.id());
        if (message.re() == null) {
            json.add("re", JsonNull.INSTANCE);
        } else {
            json.addProperty("re", message.re());
        }
        json.add("body", message.body().toJson());
        String line = GSON.toJson(json);
        // The decoder holds every rule: an encoded line must be one it accepts.
        DecodeResult check = decode(line);
        if (!check.isOk()) {
            throw new IllegalArgumentException("cannot encode " + message.type() + " (" + check.error().code() + "): "
                    + check.detail());
        }
        return line;
    }

    private static boolean isSupported(long v) {
        for (Integer supported : Protocol.SUPPORTED_VERSIONS) {
            if (supported.longValue() == v) {
                return true;
            }
        }
        return false;
    }

    private static MessageBody readBody(String type, Fields body) throws Fields.InvalidFieldException {
        if ("hello".equals(type)) {
            return HelloBody.read(body);
        } else if ("welcome".equals(type)) {
            return WelcomeBody.read(body);
        } else if ("ready".equals(type)) {
            return ReadyBody.read(body);
        } else if ("heartbeat".equals(type)) {
            return HeartbeatBody.read(body);
        } else if ("log".equals(type)) {
            return LogBody.read(body);
        } else if ("error".equals(type)) {
            return ErrorBody.read(body);
        } else if ("shutdown".equals(type) || "bye".equals(type)) {
            return ReasonBody.read(type, body);
        } else if ("enumerate".equals(type)) {
            return EnumerateBody.read(body);
        } else if ("inventory".equals(type)) {
            return InventoryBody.read(body);
        } else if ("render".equals(type)) {
            return RenderBody.read(body);
        } else if ("rendered".equals(type)) {
            return RenderedBody.read(body);
        } else if ("failed".equals(type)) {
            return FailedBody.read(body);
        } else if ("cancel".equals(type)) {
            return CancelBody.read(body);
        }
        throw new IllegalStateException("no reader for " + type);
    }

    /**
     * Parses strict JSON (RFC 8259, exactly what JavaScript's JSON.parse accepts) into a Gson tree, with
     * the nesting limit of the protocol. Numbers are doubles.
     *
     * @throws IllegalArgumentException when the text is not strict JSON
     */
    public static JsonElement parseJson(String text) {
        try {
            return StrictJson.parse(text, Protocol.MAX_NESTING_DEPTH);
        } catch (StrictJson.MalformedJsonException e) {
            throw new IllegalArgumentException("not valid JSON: " + e.getMessage(), e);
        }
    }

    /** The JSON text of a tree, written as messages are (nulls kept, no HTML escaping). */
    static String toJsonText(JsonElement json) {
        return GSON.toJson(json);
    }

    /** The id of a message when it is a valid identifier, whatever else is wrong with it. */
    private static String readableId(JsonObject raw) {
        JsonElement id = raw.get("id");
        if (id == null || !Fields.isString(id)) {
            return null;
        }
        String value = id.getAsString();
        return value.isEmpty() || value.length() > Protocol.MAX_MESSAGE_ID_LENGTH ? null : value;
    }

    /**
     * Length of the text in UTF-8, as JavaScript's TextEncoder counts it: an unpaired surrogate
     * becomes U+FFFD (3 bytes). String.getBytes would write it as '?' (1 byte).
     */
    public static int utf8Length(String text) {
        int bytes = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c < 0x80) {
                bytes += 1;
            } else if (c < 0x800) {
                bytes += 2;
            } else if (Character.isHighSurrogate(c) && i + 1 < text.length()
                    && Character.isLowSurrogate(text.charAt(i + 1))) {
                bytes += 4;
                i++;
            } else {
                bytes += 3;
            }
        }
        return bytes;
    }
}
