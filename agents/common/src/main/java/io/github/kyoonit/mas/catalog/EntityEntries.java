package io.github.kyoonit.mas.catalog;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import io.github.kyoonit.mas.protocol.Protocol;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The entity entries of an enumeration (wave 04, sections 6.1 and 6.2): one {@link RawEntry} per type
 * and per variant, built the same way in every family from the facts the adapter read and the
 * family's {@link EntityCatalog}.
 *
 * <ul>
 * <li>Group: the catalog's explicit table, else {@link EntityTypeFacts#gameGroup}, else {@code other}
 * with a warning naming the type (the table must then be completed).</li>
 * <li>Variants: the cartesian product of the entity's dimensions that apply to the options, in catalog
 * order; values of a {@code values} dimension in their order, values of a {@code discover}
 * dimension sorted by key, {@code exclude} removed. A {@code discover} dimension whose source is
 * empty is dropped (the dimension does not exist in this version: no variant is invented).</li>
 * <li>Key ({@code RawEntry.fixedVariant}): the value keys joined by {@code .} in dimension order
 * ({@code white.white_dots}); with {@code includeBabies}, every combination of an entity that has a
 * {@code baby} fragment also gets a baby entry, key {@code <key>.baby}, or {@code baby} alone for a
 * type without dimension. A type without dimension has a single adult entry with no key (null).</li>
 * <li>{@code variantProps}: dimension name → value key, plus {@code age: "baby"} for a baby; empty for
 * the adult without dimension.</li>
 * <li>{@code data}: {@code { "type": <id>, "nbt": [<fragments in dimension order, then the baby
 * fragment>], "baby": <boolean> }}; {@code $value} replaced by the discovered value.</li>
 * <li>Other fields: {@code kind} {@code entity}, {@code isBlock} false, not in the creative inventory,
 * {@code maxStackSize} 0, no traits, no legacy identity, {@code codeDriven} true, no render hints,
 * {@code entity} = group and {@link EntityTypeFacts#spawnable}.</li>
 * </ul>
 *
 * Keys are unique and deterministic: the same game and catalog give the same entries in the same
 * order (types in the order given, then combinations).
 *
 * <p>Details (wave 04, agents/common lot): a dimension whose {@code option} is off, and a
 * {@code discover} dimension left empty by its {@code exclude}, are dropped like an empty source; an
 * entity whose dimensions are all dropped is a type without dimension. The last dimension varies
 * fastest; the baby entry of a combination follows its adult. A {@link DiscoveredValue} without key
 * gets {@link #derivedKey}. A key that does not match {@code [a-z0-9_-]+}, two values of a dimension
 * with the same key, a variant key longer than {@value Protocol#MAX_VARIANT_KEY_LENGTH} characters, a
 * {@code gameGroup} outside {@link Protocol#ENTITY_GROUPS} or a type listed twice is an
 * {@link IllegalArgumentException}. Adapters send each line of {@link Result#warnings} to the engine
 * as a {@code log} message of level {@code warn} ({@link Result#reportWarnings}).
 */
public final class EntityEntries {
    /** Variant key suffix and {@code variantProps} value of a baby. */
    public static final String BABY = "baby";
    /** {@code variantProps} name of the baby marker. */
    public static final String AGE = "age";

    private static final Pattern VALUE_KEY = Pattern.compile("[a-z0-9_-]+");
    private static final Pattern NOT_KEY_CHAR = Pattern.compile("[^a-z0-9_-]");

    private EntityEntries() {
    }

    /** What {@link #build} returns. */
    public static final class Result {
        public final List<RawEntry> entries;
        /** One readable line per type whose group came from neither the table nor the game. */
        public final List<String> warnings;

        public Result(List<RawEntry> entries, List<String> warnings) {
            this.entries = Collections.unmodifiableList(entries);
            this.warnings = Collections.unmodifiableList(warnings);
        }

        /**
         * Gives each warning to {@code sink}, in order. The adapter passes its way of sending a
         * {@code log} message of level {@code warn}: {@code message -> agent.log("warn", message)}
         * ({@code session.MasAgent#log}).
         */
        public void reportWarnings(Sink sink) {
            for (String warning : warnings) {
                sink.warn(warning);
            }
        }
    }

    /** Where {@link Result#reportWarnings} sends each warning. */
    public interface Sink {
        void warn(String message);
    }

    /** One value of an active dimension: its key, and its fragment with {@code $value} replaced. */
    private static final class Choice {
        final String key;
        final String nbt;

        Choice(String key, String nbt) {
            this.key = key;
            this.nbt = nbt;
        }
    }

    /**
     * The entries of {@code types}, in their order.
     *
     * @throws IllegalArgumentException for a catalog that names a source the adapter refuses, or keys
     *         that collide (a catalog defect)
     */
    public static Result build(EntityCatalog catalog, List<EntityTypeFacts> types, EntityVariantOptions options,
            VariantValueSource source) {
        if (catalog == null || types == null || options == null || source == null) {
            throw new NullPointerException("catalog, types, options and source are required");
        }
        List<RawEntry> entries = new ArrayList<RawEntry>();
        List<String> warnings = new ArrayList<String>();
        Set<String> seen = new HashSet<String>();
        for (EntityTypeFacts type : types) {
            if (!seen.add(type.id)) {
                throw new IllegalArgumentException("entity type " + type.id + " is listed twice");
            }
            String group = catalog.group(type.id);
            if (group == null && type.gameGroup != null) {
                if (!Protocol.ENTITY_GROUPS.contains(type.gameGroup)) {
                    throw new IllegalArgumentException("entity type " + type.id + " has the game group \""
                            + type.gameGroup + "\", not one of " + Protocol.ENTITY_GROUPS);
                }
                group = type.gameGroup;
            }
            if (group == null) {
                group = "other";
                warnings.add("entity type " + type.id + " has no group in the catalog of " + catalog.family()
                        + " nor from the game: \"other\" (complete the groups table)");
            }
            addType(entries, type, group, catalog.entity(type.id), options, source);
        }
        return new Result(entries, warnings);
    }

    private static void addType(List<RawEntry> entries, EntityTypeFacts type, String group,
            EntityCatalog.Entity entity, EntityVariantOptions options, VariantValueSource source) {
        List<String> names = new ArrayList<String>();
        List<List<Choice>> dimensions = new ArrayList<List<Choice>>();
        if (entity != null) {
            for (EntityCatalog.Dimension dimension : entity.dimensions) {
                if (!applies(dimension.option, options)) {
                    continue;
                }
                List<Choice> choices = choices(type.id, dimension, source);
                if (choices.isEmpty()) {
                    continue;
                }
                names.add(dimension.name);
                dimensions.add(choices);
            }
        }
        String baby = entity != null && options.includeBabies ? entity.baby : null;
        Set<String> keys = new HashSet<String>();
        int[] index = new int[dimensions.size()];
        while (true) {
            List<Choice> combination = new ArrayList<Choice>(index.length);
            for (int d = 0; d < index.length; d++) {
                combination.add(dimensions.get(d).get(index[d]));
            }
            entries.add(entry(type, group, names, combination, null, keys));
            if (baby != null) {
                entries.add(entry(type, group, names, combination, baby, keys));
            }
            // Next combination: the last dimension varies fastest.
            int d = index.length - 1;
            while (d >= 0 && ++index[d] == dimensions.get(d).size()) {
                index[d] = 0;
                d--;
            }
            if (d < 0) {
                return;
            }
        }
    }

    private static boolean applies(String option, EntityVariantOptions options) {
        if (option == null) {
            return true;
        }
        if ("villagerLevels".equals(option)) {
            return options.villagerLevels;
        }
        if ("tropicalFish:named".equals(option)) {
            return "named".equals(options.tropicalFish);
        }
        if ("tropicalFish:all".equals(option)) {
            return "all".equals(options.tropicalFish);
        }
        throw new IllegalArgumentException("unknown dimension option " + option);
    }

    /** The values of a dimension in their final order, with their fragments. */
    private static List<Choice> choices(String id, EntityCatalog.Dimension dimension, VariantValueSource source) {
        List<Choice> choices = new ArrayList<Choice>();
        String where = "entity type " + id + ", dimension " + dimension.name;
        if (dimension.values != null) {
            for (EntityCatalog.Value value : dimension.values) {
                choices.add(new Choice(value.key, value.nbt));
            }
            return choices; // keys checked unique by the catalog
        }
        List<DiscoveredValue> discovered = source.values(dimension.discover);
        if (discovered == null) {
            throw new IllegalArgumentException(where + ": the source " + dimension.discover + " gave null");
        }
        for (DiscoveredValue value : discovered) {
            if (value == null) {
                throw new IllegalArgumentException(where + ": the source " + dimension.discover + " gave a null value");
            }
            if (dimension.exclude.contains(value.value)) {
                continue;
            }
            String key = value.key == null ? derivedKey(value.value) : value.key;
            if (!VALUE_KEY.matcher(key).matches()) {
                throw new IllegalArgumentException(where + ": the key \"" + key + "\" of the value \"" + value.value
                        + "\" must match " + VALUE_KEY.pattern());
            }
            choices.add(new Choice(key, dimension.nbt.replace(EntityCatalog.VALUE, value.value)));
        }
        Collections.sort(choices, new Comparator<Choice>() {
            @Override
            public int compare(Choice a, Choice b) {
                return a.key.compareTo(b.key);
            }
        });
        for (int i = 1; i < choices.size(); i++) {
            if (choices.get(i).key.equals(choices.get(i - 1).key)) {
                throw new IllegalArgumentException(where + ": two values of " + dimension.discover
                        + " have the key \"" + choices.get(i).key + "\"");
            }
        }
        return choices;
    }

    /**
     * The key part of a discovered value without key: the path of a namespaced identifier (after the
     * first {@code :}), lower case, every character outside {@code [a-z0-9_-]} replaced by {@code _}.
     */
    public static String derivedKey(String value) {
        int colon = value.indexOf(':');
        String path = colon < 0 ? value : value.substring(colon + 1);
        return NOT_KEY_CHAR.matcher(path.toLowerCase(Locale.ROOT)).replaceAll("_");
    }

    private static RawEntry entry(EntityTypeFacts type, String group, List<String> names, List<Choice> combination,
            String baby, Set<String> keys) {
        Map<String, Object> props = new LinkedHashMap<String, Object>();
        StringBuilder key = new StringBuilder();
        JsonArray nbt = new JsonArray();
        for (int d = 0; d < combination.size(); d++) {
            Choice choice = combination.get(d);
            props.put(names.get(d), choice.key);
            if (key.length() > 0) {
                key.append('.');
            }
            key.append(choice.key);
            nbt.add(new JsonPrimitive(choice.nbt));
        }
        if (baby != null) {
            props.put(AGE, BABY);
            if (key.length() > 0) {
                key.append('.');
            }
            key.append(BABY);
            nbt.add(new JsonPrimitive(baby));
        }
        String variant = key.length() == 0 ? null : key.toString();
        if (variant != null) {
            if (!Protocol.isVariantKey(variant)) {
                throw new IllegalArgumentException("entity type " + type.id + ": the variant key \"" + variant
                        + "\" is longer than " + Protocol.MAX_VARIANT_KEY_LENGTH + " characters");
            }
            if (!keys.add(variant)) {
                throw new IllegalArgumentException("entity type " + type.id + ": two variants have the key \""
                        + variant + "\"");
            }
        }
        JsonObject data = new JsonObject();
        data.addProperty("type", type.id);
        data.add("nbt", nbt);
        data.addProperty("baby", Boolean.valueOf(baby != null));
        return new RawEntry("entity", type.id, props, variant, false, type.names, false,
                Collections.<String>emptyList(), null, 0, Collections.<String>emptyList(), null, true,
                Collections.<String, Object>emptyMap(), data, new RawEntry.EntityInfo(group, type.spawnable));
    }
}
