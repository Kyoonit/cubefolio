package io.github.kyoonit.mas.adapter.fabric120.render;

import io.github.kyoonit.mas.catalog.DiscoveredValue;
import io.github.kyoonit.mas.catalog.VariantValueSource;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.function.Consumer;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.ByteTag;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.animal.MushroomCow;
import net.minecraft.world.entity.animal.Panda;
import net.minecraft.world.entity.animal.Parrot;
import net.minecraft.world.entity.animal.Rabbit;
import net.minecraft.world.entity.animal.Fox;
import net.minecraft.world.entity.animal.TropicalFish;
import net.minecraft.world.entity.animal.axolotl.Axolotl;
import net.minecraft.world.entity.animal.horse.Llama;
import net.minecraft.world.entity.animal.horse.Markings;
import net.minecraft.world.entity.animal.horse.Variant;
import net.minecraft.world.entity.monster.Shulker;
import net.minecraft.world.entity.vehicle.Boat;
import net.minecraft.world.item.DyeColor;

/**
 * The values of the {@code discover} dimensions of {@code catalog/entities.json}, read from the game
 * of this session (Minecraft 1.19.3 to 1.20.4): registries of the studio world, and the game's own
 * enumerations. Each value is what the game itself writes in the entity's saved data (NBT of the era),
 * so that the catalog's template rebuilds exactly that data; nothing is invented.
 *
 * <table>
 * <caption>Sources</caption>
 * <tr><td>{@code registry:<id>}</td><td>every entry of that registry of the studio world (the
 * built-in ones included: cat, frog, painting variants, villager types and professions are built in
 * in this family): its identifier, key derived by agents/common (path of the identifier)</td></tr>
 * <tr><td>{@code dye_color}</td><td>{@code DyeColor}: the byte the game saves ({@code 14b}), key the
 * colour's name</td></tr>
 * <tr><td>{@code shulker_color}</td><td>the 16 dye colours, plus the colour a new shulker saves
 * (undyed), key {@code default}</td></tr>
 * <tr><td>{@code axolotl_variant}, {@code parrot_variant}, {@code rabbit_variant},
 * {@code llama_variant}</td><td>the enumeration's saved number, key its serialized name</td></tr>
 * <tr><td>{@code fox_variant}, {@code mooshroom_variant}, {@code panda_gene}</td><td>the
 * enumeration's serialized name, saved as a string ({@code Fox.Type}, {@code MushroomCow.MushroomType},
 * {@code Panda.Gene})</td></tr>
 * <tr><td>{@code horse_coat}</td><td>every colour × markings, packed as {@code Horse} packs its
 * {@code Variant} (colour in the low byte, markings in the next one); key
 * {@code <colour>-<markings>}</td></tr>
 * <tr><td>{@code tropical_fish_named}</td><td>{@code TropicalFish.COMMON_VARIANTS} (the 22 named
 * fish), packed as the game saves them; key {@code <pattern>-<base colour>-<pattern colour>}</td></tr>
 * <tr><td>{@code tropical_fish_all}</td><td>every pattern × base colour × pattern colour the game can
 * spawn (12 × 16 × 16), same packing and key</td></tr>
 * <tr><td>{@code boat_type}</td><td>{@code Boat.Type}: the wood a boat or chest boat saves as its
 * {@code Type} string (one boat entity per kind, the wood being data), key the same name; only the
 * woods whose planks the studio world enables (the bamboo raft of 1.19.3 and 1.19.4, and the cherry
 * boat of 1.19.4, need the experimental {@code update_1_20} flag, as their items do), the others
 * named in a warning, as entity types behind a flag are</td></tr>
 * </table>
 */
final class EntityVariants implements VariantValueSource {
    static final String REGISTRY = "registry:";

    private final ClientLevel level;
    private final Consumer<String> warn;

    EntityVariants(ClientLevel level, Consumer<String> warn) {
        this.level = level;
        this.warn = warn;
    }

    @Override
    public List<DiscoveredValue> values(String source) {
        if (source.startsWith(REGISTRY)) {
            return registry(source.substring(REGISTRY.length()));
        }
        List<DiscoveredValue> values = new ArrayList<>();
        switch (source) {
            case "dye_color":
                for (DyeColor color : DyeColor.values()) {
                    values.add(new DiscoveredValue(color.getId() + "b", color.getSerializedName()));
                }
                break;
            case "shulker_color":
                values.addAll(values("dye_color"));
                values.add(new DiscoveredValue(undyedShulker(), "default"));
                break;
            case "axolotl_variant":
                for (Axolotl.Variant v : Axolotl.Variant.values()) {
                    values.add(new DiscoveredValue(Integer.toString(v.getId()), v.getSerializedName()));
                }
                break;
            case "parrot_variant":
                for (Parrot.Variant v : Parrot.Variant.values()) {
                    values.add(new DiscoveredValue(Integer.toString(v.getId()), v.getSerializedName()));
                }
                break;
            case "rabbit_variant":
                for (Rabbit.Variant v : Rabbit.Variant.values()) {
                    values.add(new DiscoveredValue(Integer.toString(v.id()), v.getSerializedName()));
                }
                break;
            case "llama_variant":
                for (Llama.Variant v : Llama.Variant.values()) {
                    values.add(new DiscoveredValue(Integer.toString(v.getId()), v.getSerializedName()));
                }
                break;
            case "fox_variant":
                for (Fox.Type v : Fox.Type.values()) {
                    values.add(new DiscoveredValue(v.getSerializedName(), v.getSerializedName()));
                }
                break;
            case "mooshroom_variant":
                for (MushroomCow.MushroomType v : MushroomCow.MushroomType.values()) {
                    values.add(new DiscoveredValue(v.getSerializedName(), v.getSerializedName()));
                }
                break;
            case "panda_gene":
                for (Panda.Gene v : Panda.Gene.values()) {
                    values.add(new DiscoveredValue(v.getSerializedName(), v.getSerializedName()));
                }
                break;
            case "horse_coat":
                for (Variant color : Variant.values()) {
                    for (Markings markings : Markings.values()) {
                        // Horse#setVariantAndMarkings: colour in the low byte, markings in the next one.
                        int packed = color.getId() & 0xFF | markings.getId() << 8 & 0xFF00;
                        values.add(new DiscoveredValue(Integer.toString(packed),
                                color.getSerializedName() + "-" + markings.name().toLowerCase(Locale.ROOT)));
                    }
                }
                break;
            case "tropical_fish_named":
                for (TropicalFish.Variant v : TropicalFish.COMMON_VARIANTS) {
                    values.add(fish(v));
                }
                break;
            case "tropical_fish_all":
                for (TropicalFish.Pattern pattern : TropicalFish.Pattern.values()) {
                    for (DyeColor base : DyeColor.values()) {
                        for (DyeColor patternColor : DyeColor.values()) {
                            values.add(fish(new TropicalFish.Variant(pattern, base, patternColor)));
                        }
                    }
                }
                break;
            case "boat_type":
                for (Boat.Type v : Boat.Type.values()) {
                    if (!v.getPlanks().isEnabled(level.enabledFeatures())) {
                        warn.accept("boat type " + v.getSerializedName() + " needs a feature flag the studio world "
                                + "does not enable: not listed");
                        continue;
                    }
                    values.add(new DiscoveredValue(v.getSerializedName(), v.getSerializedName()));
                }
                break;
            default:
                throw new IllegalArgumentException("the fabric-1.19.3-1.20.4 agent has no variant source \""
                        + source + "\"");
        }
        return values;
    }

    private List<DiscoveredValue> registry(String name) {
        ResourceLocation id = ResourceLocation.tryParse(name);
        if (id == null) {
            throw new IllegalArgumentException("\"" + name + "\" is not a registry identifier");
        }
        ResourceKey<Registry<Object>> key = ResourceKey.createRegistryKey(id);
        Optional<Registry<Object>> registry = level.registryAccess().registry(key);
        if (registry.isEmpty()) {
            @SuppressWarnings("unchecked")
            Registry<Object> builtIn = (Registry<Object>) BuiltInRegistries.REGISTRY.get(id);
            registry = Optional.ofNullable(builtIn);
        }
        if (registry.isEmpty()) {
            // Every registry the catalog names exists from 1.19.3: a missing one is a catalog defect.
            throw new IllegalArgumentException("the studio world has no registry " + id);
        }
        List<DiscoveredValue> values = new ArrayList<>();
        for (ResourceKey<Object> entry : registry.get().registryKeySet()) {
            values.add(new DiscoveredValue(entry.location().toString(), null));
        }
        return values;
    }

    private static DiscoveredValue fish(TropicalFish.Variant v) {
        return new DiscoveredValue(Integer.toString(v.getPackedId()), v.pattern().getSerializedName() + "-"
                + v.baseColor().getSerializedName() + "-" + v.patternColor().getSerializedName());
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
