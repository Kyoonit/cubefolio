package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonObject;

/**
 * Optional entity variants of an enumeration ({@code enumerate.entityVariants}, AGENT_PROTOCOL.md,
 * section 4.1): baby variants, every tropical fish pattern or only the named ones, villager levels.
 * Absent or null in the message: {@link #DEFAULTS}.
 */
public final class EntityVariantOptions {
    /** No babies, the named tropical fish, no villager levels. */
    public static final EntityVariantOptions DEFAULTS = new EntityVariantOptions(false, "named", false);

    public final boolean includeBabies;
    /** One of {@link Protocol#TROPICAL_FISH_MODES}. */
    public final String tropicalFish;
    public final boolean villagerLevels;

    public EntityVariantOptions(boolean includeBabies, String tropicalFish, boolean villagerLevels) {
        if (!Protocol.TROPICAL_FISH_MODES.contains(tropicalFish)) {
            throw new IllegalArgumentException("unknown tropical fish mode " + tropicalFish);
        }
        this.includeBabies = includeBabies;
        this.tropicalFish = tropicalFish;
        this.villagerLevels = villagerLevels;
    }

    static EntityVariantOptions read(Fields f) throws Fields.InvalidFieldException {
        return new EntityVariantOptions(f.bool("includeBabies"), f.oneOf("tropicalFish", Protocol.TROPICAL_FISH_MODES),
                f.bool("villagerLevels"));
    }

    JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("includeBabies", includeBabies);
        json.addProperty("tropicalFish", tropicalFish);
        json.addProperty("villagerLevels", villagerLevels);
        return json;
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof EntityVariantOptions)) {
            return false;
        }
        EntityVariantOptions that = (EntityVariantOptions) other;
        return includeBabies == that.includeBabies && tropicalFish.equals(that.tropicalFish)
                && villagerLevels == that.villagerLevels;
    }

    @Override
    public int hashCode() {
        return (includeBabies ? 1 : 0) + 2 * tropicalFish.hashCode() + (villagerLevels ? 4 : 0);
    }

    @Override
    public String toString() {
        return "EntityVariantOptions(babies " + includeBabies + ", tropical fish " + tropicalFish + ", levels "
                + villagerLevels + ")";
    }
}
