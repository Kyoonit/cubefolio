package io.github.kyoonit.mas.catalog;

import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.protocol.InventoryEntry;
import java.util.ArrayList;
import java.util.List;

/**
 * From what the adapter read to what the engine receives: {@link EntryMerger#merge}, then
 * {@link VariantKeys#compute}, then one {@link InventoryEntry} per element, each checked against the
 * schema of the protocol. An entry the engine would refuse fails the whole enumeration with a message
 * that names it: nothing is dropped silently.
 */
public final class InventoryBuilder {
    private InventoryBuilder() {
    }

    /**
     * @throws IllegalArgumentException when an entry is invalid or two keys collide
     */
    public static List<InventoryEntry> build(List<RawEntry> raw) {
        List<RawEntry> merged = EntryMerger.merge(raw);
        List<String> keys = VariantKeys.compute(merged);
        List<InventoryEntry> entries = new ArrayList<InventoryEntry>(merged.size());
        for (int i = 0; i < merged.size(); i++) {
            RawEntry entry = merged.get(i);
            InventoryEntry built = convert(entry, keys.get(i));
            String problem = built.problem();
            if (problem != null) {
                throw new IllegalArgumentException("invalid " + entry.kind + " entry " + entry.id
                        + (keys.get(i) == null ? "" : " (" + keys.get(i) + ")") + ": " + problem);
            }
            entries.add(built);
        }
        return entries;
    }

    static InventoryEntry convert(RawEntry entry, String key) {
        InventoryEntry.Legacy legacy = entry.legacy == null ? null
                : new InventoryEntry.Legacy(entry.legacy.numericId, entry.legacy.meta, entry.legacy.unlocalizedName);
        InventoryEntry.Entity entity = entry.entity == null ? null
                : new InventoryEntry.Entity(entry.entity.group, entry.entity.spawnable);
        Long order = entry.creativeOrder == null ? null : Long.valueOf(entry.creativeOrder.longValue());
        return new InventoryEntry(entry.kind, entry.id, key, entry.variantProps, entry.isBlock, entry.names,
                entry.creativeIn, entry.tabs, order, entry.maxStackSize, entry.traits, legacy, entry.codeDriven,
                entry.renderHints, entry.data, entity);
    }
}
