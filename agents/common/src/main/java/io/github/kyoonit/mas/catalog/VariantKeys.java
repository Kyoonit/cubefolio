package io.github.kyoonit.mas.catalog;

import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.protocol.Protocol;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * Variant keys of the merged entries (plan of wave 03, 2.3; docs/ASSET_FORMAT.md, A.2). The key names
 * the image file ({@code <name>__<key>.png}): it must be stable from one session to the next, readable,
 * and unique among the entries of one {@code kind} and {@code id}.
 *
 * <ol>
 * <li>Entries are grouped by ({@code kind}, {@code id}).</li>
 * <li>An entry with a {@code fixedVariant} (assemblies of the catalog: {@code open}, {@code stage-3}…)
 * has that key; it must match {@code [a-z0-9_.-]{1,64}}.</li>
 * <li>A group of one entry without {@code fixedVariant} has no key ({@code null}). An {@code entity}
 * entry (wave 04, {@link EntityEntries}) always has its {@code fixedVariant} as key, null included:
 * the adult without dimension keeps no key next to its baby ({@code baby}); two entity entries of
 * one type without key are an error.</li>
 * <li>Otherwise the candidate comes from {@code variantProps}: none → {@code default}; {@code meta}
 * alone, an integer → {@code meta-<n>}; one property → {@link #sanitize}(value); several → the
 * sanitized values joined by {@code .} in the alphabetical order of the property names, cut to 64.
 * Values: strings as they are, integral numbers without a fraction, booleans as {@code true} or
 * {@code false}.</li>
 * <li>When several entries of a group have the same candidate, each of them gets {@code -} and the
 * first 8 hexadecimal digits of the SHA-256 of its canonical {@code data} ({@link CanonicalJson}), the
 * candidate being cut so that the key fits in 64 characters.</li>
 * </ol>
 *
 * A key depends only on the entry and its group, never on the order of arrival: the same game gives
 * the same keys. Keys still equal after step 5 (two entries with the same data cannot remain after
 * the merge) are an error, never renamed silently.
 */
public final class VariantKeys {
    private static final int SUFFIX_LENGTH = 8;

    private VariantKeys() {
    }

    /**
     * The key of each entry, in the order of {@code merged} (null for a single entry without variant).
     *
     * @throws IllegalArgumentException for an invalid {@code fixedVariant} or keys that stay equal
     */
    public static List<String> compute(List<RawEntry> merged) {
        Map<String, List<Integer>> groups = new LinkedHashMap<String, List<Integer>>();
        for (int i = 0; i < merged.size(); i++) {
            RawEntry entry = merged.get(i);
            String group = entry.kind + "\n" + entry.id;
            List<Integer> members = groups.get(group);
            if (members == null) {
                members = new ArrayList<Integer>(1);
                groups.put(group, members);
            }
            members.add(Integer.valueOf(i));
        }
        String[] keys = new String[merged.size()];
        for (List<Integer> members : groups.values()) {
            assignGroup(merged, members, keys);
        }
        List<String> result = new ArrayList<String>(keys.length);
        for (String key : keys) {
            result.add(key);
        }
        return result;
    }

    private static void assignGroup(List<RawEntry> merged, List<Integer> members, String[] keys) {
        String[] candidates = new String[members.size()];
        Map<String, Integer> counts = new HashMap<String, Integer>();
        boolean entityWithoutKey = false;
        for (int m = 0; m < members.size(); m++) {
            RawEntry entry = merged.get(members.get(m).intValue());
            String candidate;
            if (entry.fixedVariant == null && "entity".equals(entry.kind)) {
                if (entityWithoutKey) {
                    throw new IllegalArgumentException("two entity entries of " + entry.id + " have no variant key");
                }
                entityWithoutKey = true;
                candidate = null;
            } else if (entry.fixedVariant != null) {
                if (!Protocol.isVariantKey(entry.fixedVariant)) {
                    throw new IllegalArgumentException("invalid fixed variant \"" + entry.fixedVariant + "\" for "
                            + entry.kind + " " + entry.id + ": expected [a-z0-9_.-]{1,64}");
                }
                candidate = entry.fixedVariant;
            } else if (members.size() == 1) {
                candidate = null;
            } else {
                candidate = candidate(entry.variantProps);
            }
            candidates[m] = candidate;
            if (candidate != null) {
                Integer count = counts.get(candidate);
                counts.put(candidate, Integer.valueOf(count == null ? 1 : count.intValue() + 1));
            }
        }
        Set<String> used = new HashSet<String>();
        for (int m = 0; m < members.size(); m++) {
            RawEntry entry = merged.get(members.get(m).intValue());
            String key = candidates[m];
            if (key != null && counts.get(key).intValue() > 1) {
                key = withSuffix(key, CanonicalJson.sha256Hex(CanonicalJson.of(entry.data)));
            }
            if (key != null && !used.add(key)) {
                throw new IllegalArgumentException("two " + entry.kind + " entries of " + entry.id
                        + " have the same variant key \"" + key + "\"");
            }
            keys[members.get(m).intValue()] = key;
        }
    }

    /** The key candidate of step 4 for these properties. */
    public static String candidate(Map<String, Object> variantProps) {
        if (variantProps.isEmpty()) {
            return "default";
        }
        if (variantProps.size() == 1 && variantProps.containsKey("meta")) {
            Object meta = variantProps.get("meta");
            if (meta instanceof Number) {
                String integer = CanonicalJson.integerText(((Number) meta).doubleValue());
                if (integer != null) {
                    return fit("meta-" + integer);
                }
            }
        }
        Map<String, Object> sorted = new TreeMap<String, Object>(variantProps);
        StringBuilder joined = new StringBuilder();
        for (Object value : sorted.values()) {
            if (joined.length() > 0) {
                joined.append('.');
            }
            joined.append(sanitize(text(value)));
        }
        return fit(joined.toString());
    }

    /**
     * A property value as a key fragment: lower case; the {@code minecraft:} prefix removed; another
     * {@code ns:path} becomes {@code ns.path}; {@code /} becomes {@code .}; any character outside
     * {@code a-z0-9_.-} becomes {@code _}; repeated {@code _} are reduced to one; cut to 64. An empty
     * result becomes {@code _}.
     */
    public static String sanitize(String value) {
        String text = value.toLowerCase(Locale.ROOT);
        int colon = text.indexOf(':');
        if (colon >= 0) {
            String namespace = text.substring(0, colon);
            String path = text.substring(colon + 1);
            text = "minecraft".equals(namespace) ? path : namespace + "." + path;
        }
        StringBuilder out = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '/') {
                c = '.';
            } else if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '.' || c == '-')) {
                c = '_';
            }
            if (c == '_' && out.length() > 0 && out.charAt(out.length() - 1) == '_') {
                continue;
            }
            out.append(c);
        }
        return out.length() == 0 ? "_" : fit(out.toString());
    }

    private static String text(Object value) {
        if (value instanceof Number) {
            double number = ((Number) value).doubleValue();
            String integer = CanonicalJson.integerText(number);
            return integer != null ? integer : Double.toString(number);
        }
        return String.valueOf(value);
    }

    private static String fit(String key) {
        String cut = key.length() <= Protocol.MAX_VARIANT_KEY_LENGTH ? key : key.substring(0, Protocol.MAX_VARIANT_KEY_LENGTH);
        return cut.isEmpty() ? "_" : cut;
    }

    private static String withSuffix(String key, String hash) {
        int room = Protocol.MAX_VARIANT_KEY_LENGTH - 1 - SUFFIX_LENGTH;
        String base = key.length() <= room ? key : key.substring(0, room);
        return base + "-" + hash.substring(0, SUFFIX_LENGTH);
    }
}
