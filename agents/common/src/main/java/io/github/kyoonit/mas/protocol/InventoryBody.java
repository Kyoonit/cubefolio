package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * {@code inventory}: one chunk of the answer to {@code enumerate} ({@code re} = its id), at most
 * {@link Protocol#INVENTORY_CHUNK_MAX_ENTRIES} entries and one line under {@link Protocol#MAX_LINE_BYTES}.
 */
public final class InventoryBody implements MessageBody {
    public final List<InventoryEntry> entries;
    /** 0, 1, 2… in sending order. */
    public final long chunk;
    public final boolean lastChunk;

    public InventoryBody(List<InventoryEntry> entries, long chunk, boolean lastChunk) {
        this.entries = Collections.unmodifiableList(new ArrayList<InventoryEntry>(entries));
        this.chunk = chunk;
        this.lastChunk = lastChunk;
    }

    static InventoryBody read(Fields f) throws Fields.InvalidFieldException {
        List<Fields> items = f.objects("entries", 0, Protocol.INVENTORY_CHUNK_MAX_ENTRIES);
        List<InventoryEntry> entries = new ArrayList<InventoryEntry>(items.size());
        for (Fields item : items) {
            entries.add(InventoryEntry.read(item));
        }
        return new InventoryBody(entries, f.integer("chunk", 0, Long.MAX_VALUE), f.bool("lastChunk"));
    }

    /** UTF-8 length of the entry as it appears in a line, without the separating comma. */
    public static int encodedLength(InventoryEntry entry) {
        return MessageCodec.utf8Length(MessageCodec.toJsonText(entry.toJson()));
    }

    @Override
    public String type() {
        return "inventory";
    }

    @Override
    public JsonObject toJson() {
        JsonArray array = new JsonArray();
        for (InventoryEntry entry : entries) {
            array.add(entry.toJson());
        }
        JsonObject json = new JsonObject();
        json.add("entries", array);
        json.addProperty("chunk", chunk);
        json.addProperty("lastChunk", lastChunk);
        return json;
    }
}
