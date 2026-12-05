package io.github.kyoonit.mas.adapter.fabric119.render;

import io.github.kyoonit.mas.catalog.DiscoveredValue;
import io.github.kyoonit.mas.catalog.VariantValueSource;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import net.minecraft.SharedConstants;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.Registry;
import net.minecraft.nbt.ByteTag;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.animal.Fox;
import net.minecraft.world.entity.animal.Panda;
import net.minecraft.world.entity.animal.TropicalFish;
import net.minecraft.world.entity.animal.axolotl.Axolotl;
import net.minecraft.world.entity.animal.horse.Markings;
import net.minecraft.world.entity.animal.horse.Variant;
import net.minecraft.world.entity.monster.Shulker;
import net.minecraft.world.entity.vehicle.Boat;
import net.minecraft.world.item.DyeColor;

/**
 * The values of the {@code discover} dimensions of {@code catalog/entities.json}, read from the game
 * of this session (Minecraft 1.17 to 1.19.2): its registries and its own enumerations. Each value is
 * what the game itself writes in the entity's saved data (NBT of the version), so that the catalog's
 * template rebuilds exactly that data; nothing is invented. The variants these versions keep as bare
 * numbers (parrot, rabbit, llama; the cat before 1.19) or behind a private field (mooshroom) are
 * listed in the catalog itself, read from the game's code.
 *
 * <table>
 * <caption>Sources</caption>
 * <tr><td>{@code registry:<id>}</td><td>every entry of that built-in registry, in registration
 * order (painting motives before 1.19, painting and cat and frog variants from 1.19, villager types
 * and professions): its identifier, key derived by agents/common (path of the identifier)</td></tr>
 * <tr><td>{@code dye_color}</td><td>{@code DyeColor}: the byte the game saves ({@code 14b}), key the
 * colour's name</td></tr>
 * <tr><td>{@code shulker_color}</td><td>the 16 dye colours, plus the colour a new shulker saves
 * (undyed), key {@code default}</td></tr>
 * <tr><td>{@code axolotl_variant}</td><td>{@code Axolotl.Variant} in the order of its numbers: the
 * number the game saves, key the variant's name</td></tr>
 * <tr><td>{@code fox_variant}, {@code panda_gene}, {@code boat_type}</td><td>the enumeration's name,
 * saved as a string ({@code Fox.Type}, {@code Panda.Gene}, {@code Boat.Type}: the boat and, from 1.19,
 * the chest boat are one entity each, the wood being data)</td></tr>
 * <tr><td>{@code horse_coat}</td><td>every colour × markings, packed as {@code Horse} packs its
 * {@code Variant} (colour in the low byte, markings in the next one); key
 * {@code <colour>-<markings>}, the enumerations' names in lower case</td></tr>
 * <tr><td>{@code tropical_fish_named}</td><td>{@code TropicalFish.COMMON_VARIANTS} (the 22 named
 * fish), packed as the game saves them; key {@code <pattern>-<base colour>-<pattern colour>}</td></tr>
 * <tr><td>{@code tropical_fish_all}</td><td>every shape × pattern × base colour × pattern colour the
 * game draws (2 × 6 × 16 × 16: the bounds its renderer clamps to), same packing and key</td></tr>
 * </table>
 */
final class EntityVariants implements VariantValueSource {
    static final String REGISTRY = "registry:";
    private static final String FISH_TYPE = "entity.minecraft.tropical_fish.type.";
    /** Bound of the probes of the tropical fish shapes and patterns (a byte each in the packed value). */
    private static final int BYTE = 256;

    private final ClientLevel level;

    EntityVariants(ClientLevel level) {
        this.level = level;
    }

    @Override
    public List<DiscoveredValue> values(String source) {
        if (source.startsWith(REGISTRY)) {
            return registry(source.substring(REGISTRY.length()));
        }
        List<DiscoveredValue> values = new ArrayList<>();
        switch (source) {
            case "dye_color" -> {
                for (DyeColor color : DyeColor.values()) {
                    values.add(new DiscoveredValue(color.getId() + "b", color.getSerializedName()));
                }
            }
            case "shulker_color" -> {
                values.addAll(values("dye_color"));
                values.add(new DiscoveredValue(undyedShulker(), "default"));
            }
            case "axolotl_variant" -> {
                // Axolotl#addAdditionalSaveData: the variant's number, as an int.
                for (Axolotl.Variant v : Axolotl.Variant.BY_ID) {
                    values.add(new DiscoveredValue(Integer.toString(v.getId()), v.getName()));
                }
            }
            case "fox_variant" -> {
                for (Fox.Type v : Fox.Type.values()) {
                    values.add(new DiscoveredValue(v.getName(), v.getName()));
                }
            }
            case "panda_gene" -> {
                for (Panda.Gene v : Panda.Gene.values()) {
                    values.add(new DiscoveredValue(v.getName(), v.getName()));
                }
            }
            case "boat_type" -> {
                for (Boat.Type v : Boat.Type.values()) {
                    values.add(new DiscoveredValue(v.getName(), v.getName()));
                }
            }
            case "horse_coat" -> {
                for (Variant color : Variant.values()) {
                    for (Markings markings : Markings.values()) {
                        // Horse#setVariantAndMarkings: colour in the low byte, markings in the next one.
                        int packed = color.getId() & 0xFF | markings.getId() << 8 & 0xFF00;
                        values.add(new DiscoveredValue(Integer.toString(packed), color.name().toLowerCase(Locale.ROOT)
                                + "-" + markings.name().toLowerCase(Locale.ROOT)));
                    }
                }
            }
            case "tropical_fish_named" -> {
                for (int packed : TropicalFish.COMMON_VARIANTS) {
                    values.add(fish(packed));
                }
            }
            case "tropical_fish_all" -> {
                // The shapes and patterns the renderer draws: TropicalFish clamps the shape byte to 1
                // and the pattern byte to 5, so a value past the bound draws the last one again.
                for (int shape = 0; shape < BYTE && TropicalFish.getBaseVariant(shape) == shape; shape++) {
                    String previous = null;
                    for (int pattern = 0; pattern < BYTE; pattern++) {
                        String name = patternName(shape | pattern << 8);
                        if (name.equals(previous)) {
                            break;
                        }
                        previous = name;
                        for (DyeColor base : DyeColor.values()) {
                            for (DyeColor patternColor : DyeColor.values()) {
                                values.add(fish(shape | pattern << 8 | base.getId() << 16 | patternColor.getId() << 24));
                            }
                        }
                    }
                }
            }
            default -> throw new IllegalArgumentException(
                    "the fabric-1.17-1.19.2 agent has no variant source \"" + source + "\"");
        }
        return values;
    }

    private static List<DiscoveredValue> registry(String name) {
        ResourceLocation id = ResourceLocation.tryParse(name);
        if (id == null) {
            throw new IllegalArgumentException("\"" + name + "\" is not a registry identifier");
        }
        Registry<?> registry = Registry.REGISTRY.get(id);
        if (registry == null) {
            // Every registry the catalog of a version names exists in it: a missing one is a catalog defect.
            throw new IllegalArgumentException("Minecraft " + SharedConstants.getCurrentVersion().getName()
                    + " has no built-in registry " + id);
        }
        return entries(registry);
    }

    private static <T> List<DiscoveredValue> entries(Registry<T> registry) {
        List<DiscoveredValue> values = new ArrayList<>();
        for (T entry : registry) {
            values.add(new DiscoveredValue(registry.getKey(entry).toString(), null));
        }
        return values;
    }

    /** The pattern's name, as the game names the fish type ({@code entity.minecraft.tropical_fish.type.kob}). */
    private static String patternName(int packed) {
        String key = TropicalFish.getFishTypeName(packed);
        if (!key.startsWith(FISH_TYPE)) {
            throw new IllegalStateException("unexpected tropical fish type key " + key);
        }
        return key.substring(FISH_TYPE.length());
    }

    private static DiscoveredValue fish(int packed) {
        return new DiscoveredValue(Integer.toString(packed), patternName(packed) + "-"
                + TropicalFish.getBaseColor(packed).getSerializedName() + "-"
                + TropicalFish.getPatternColor(packed).getSerializedName());
    }

    /** The {@code Color} a shulker created by the game saves before any dye: the undyed shulker. */
    private String undyedShulker() {
        Shulker shulker = EntityType.SHULKER.create(level);
        if (shulker == null) {
            throw new IllegalStateException("the game refused to create a shulker");
        }
        try {
            Tag color = shulker.saveWithoutId(new CompoundTag()).get("Color");
            if (!(color instanceof ByteTag)) {
                throw new IllegalStateException("a new shulker saves no Color byte (" + color + ")");
            }
            return color.toString();
        } finally {
            shulker.discard();
        }
    }
}
