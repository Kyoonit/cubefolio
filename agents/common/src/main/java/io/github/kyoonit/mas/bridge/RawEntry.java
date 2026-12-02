package io.github.kyoonit.mas.bridge;

import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * One element as the adapter reads it from the game, before agents/common merges duplicates and
 * computes its variant key (catalog.VariantKeys). Field meanings: AGENT_PROTOCOL.md, section 5.
 */
public final class RawEntry {
    /** {@code item}, {@code block} or {@code entity}. */
    public final String kind;
    public final String id;
    /**
     * What distinguishes this element from the other entries of the same id: values are String,
     * Number (integral) or Boolean. Before 1.13, a metadata sub-item has {@code meta} (Integer).
     */
    public final Map<String, Object> variantProps;
    /**
     * Fixed variant key, for assemblies of the catalog ({@code open}, {@code stage-3}…); null
     * otherwise, and agents/common computes the key from {@link #variantProps}.
     */
    public final String fixedVariant;
    public final boolean isBlock;
    /** Display names by language code; {@code en_us} is required. */
    public final Map<String, String> names;
    public final boolean creativeIn;
    /** Creative tabs of this occurrence (one entry per tab is allowed), empty when absent. */
    public final List<String> tabs;
    /** Rank in the game's full creative listing, or null when absent. */
    public final Integer creativeOrder;
    public final int maxStackSize;
    /** {@code plant}, {@code damageable}, {@code wearable}, {@code operator}. */
    public final List<String> traits;
    /** Before 1.13, otherwise null. */
    public final Legacy legacy;
    public final boolean codeDriven;
    /** Values are String, Number, Boolean or null. */
    public final Map<String, Object> renderHints;
    /** Opaque to the engine; given back in {@link RenderTarget#data}. */
    public final JsonObject data;
    /** Entities only (wave 04), otherwise null. */
    public final EntityInfo entity;

    public RawEntry(String kind, String id, Map<String, Object> variantProps, String fixedVariant, boolean isBlock,
            Map<String, String> names, boolean creativeIn, List<String> tabs, Integer creativeOrder,
            int maxStackSize, List<String> traits, Legacy legacy, boolean codeDriven,
            Map<String, Object> renderHints, JsonObject data, EntityInfo entity) {
        if (kind == null || id == null || names == null || data == null) {
            throw new NullPointerException("kind, id, names and data are required");
        }
        this.kind = kind;
        this.id = id;
        this.variantProps = Collections.unmodifiableMap(new LinkedHashMap<String, Object>(
                variantProps == null ? Collections.<String, Object>emptyMap() : variantProps));
        this.fixedVariant = fixedVariant;
        this.isBlock = isBlock;
        this.names = Collections.unmodifiableMap(new LinkedHashMap<String, String>(names));
        this.creativeIn = creativeIn;
        this.tabs = Collections.unmodifiableList(new ArrayList<String>(
                tabs == null ? Collections.<String>emptyList() : tabs));
        this.creativeOrder = creativeOrder;
        this.maxStackSize = maxStackSize;
        this.traits = Collections.unmodifiableList(new ArrayList<String>(
                traits == null ? Collections.<String>emptyList() : traits));
        this.legacy = legacy;
        this.codeDriven = codeDriven;
        this.renderHints = Collections.unmodifiableMap(new LinkedHashMap<String, Object>(
                renderHints == null ? Collections.<String, Object>emptyMap() : renderHints));
        this.data = data;
        this.entity = entity;
    }

    /** Numeric identity of an element before 1.13. */
    public static final class Legacy {
        public final int numericId;
        public final int meta;
        public final String unlocalizedName;

        public Legacy(int numericId, int meta, String unlocalizedName) {
            this.numericId = numericId;
            this.meta = meta;
            this.unlocalizedName = unlocalizedName;
        }
    }

    /** Entity facts (wave 04). */
    public static final class EntityInfo {
        /** One of the groups of AGENT_PROTOCOL.md, section 5 ({@code animal}, {@code monster}…). */
        public final String group;
        public final boolean spawnable;

        public EntityInfo(String group, boolean spawnable) {
            this.group = group;
            this.spawnable = spawnable;
        }
    }
}
