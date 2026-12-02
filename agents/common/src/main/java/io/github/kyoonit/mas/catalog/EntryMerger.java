package io.github.kyoonit.mas.catalog;

import io.github.kyoonit.mas.bridge.RawEntry;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Merges the occurrences of one element (plan of wave 03, 2.2). The game lists a stack once per
 * creative tab that shows it; two raw entries are the same element when they have the same
 * {@code kind}, the same {@code id} and the same {@code data} (compared by {@link CanonicalJson}).
 *
 * <p>The merged entry keeps every field of the first occurrence, except: {@code tabs} = the tabs of
 * all occurrences in order of appearance, without repeats; {@code creativeOrder} = the smallest
 * non-null rank (null when none has one); {@code creativeIn} = true when any occurrence is in the
 * creative inventory. Entries keep the order of their first occurrence.
 */
public final class EntryMerger {
    private EntryMerger() {
    }

    /** The merged list; {@code raw} is not modified. */
    public static List<RawEntry> merge(List<RawEntry> raw) {
        Map<String, List<RawEntry>> groups = new LinkedHashMap<String, List<RawEntry>>();
        for (RawEntry entry : raw) {
            String key = identity(entry);
            List<RawEntry> group = groups.get(key);
            if (group == null) {
                group = new ArrayList<RawEntry>(1);
                groups.put(key, group);
            }
            group.add(entry);
        }
        List<RawEntry> merged = new ArrayList<RawEntry>(groups.size());
        for (List<RawEntry> group : groups.values()) {
            merged.add(group.size() == 1 ? group.get(0) : combine(group));
        }
        return merged;
    }

    /** What makes two raw entries the same element. */
    static String identity(RawEntry entry) {
        return entry.kind + "\n" + entry.id + "\n" + CanonicalJson.of(entry.data);
    }

    private static RawEntry combine(List<RawEntry> group) {
        RawEntry first = group.get(0);
        Set<String> tabs = new LinkedHashSet<String>();
        Integer order = null;
        boolean in = false;
        for (RawEntry entry : group) {
            tabs.addAll(entry.tabs);
            if (entry.creativeOrder != null && (order == null || entry.creativeOrder.intValue() < order.intValue())) {
                order = entry.creativeOrder;
            }
            in |= entry.creativeIn;
        }
        return new RawEntry(first.kind, first.id, first.variantProps, first.fixedVariant, first.isBlock, first.names, in,
                new ArrayList<String>(tabs), order, first.maxStackSize, first.traits, first.legacy, first.codeDriven,
                first.renderHints, first.data, first.entity);
    }
}
