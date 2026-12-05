package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.adapter.legacy114.mixin.TropicalFishAccessor;
import io.github.kyoonit.mas.catalog.DiscoveredValue;
import io.github.kyoonit.mas.catalog.VariantValueSource;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.entity.EntityType;
import net.minecraft.entity.living.mob.monster.ShulkerEntity;
import net.minecraft.entity.vehicle.BoatEntity;
import net.minecraft.item.DyeColor;
import net.minecraft.nbt.NbtByte;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtElement;
import net.minecraft.resource.Identifier;
import net.minecraft.world.World;

/**
 * The values of the {@code discover} dimensions of the family's {@code catalog/entities.json}, read
 * from the game of this session (Minecraft 1.13 or 1.14): its registries and its own enumerations.
 * Each value is what the game itself writes in the entity's saved data, so that the catalog's
 * template rebuilds exactly that data; nothing is invented. The variants these versions keep as bare
 * numbers (ocelot and cat, parrot, rabbit, llama, the 1.13 villager) are listed in the catalog itself,
 * read from the game's code.
 *
 * <ul>
 * <li>{@code registry:<id>}: every entry of that registry in registration order (painting motives;
 * villager types and professions, 1.14): its identifier, key derived by agents/common.</li>
 * <li>{@code dye_color}: {@code DyeColor}, the byte the game saves ({@code 14b}), key the colour's
 * name.</li>
 * <li>{@code shulker_color}: the 16 dye colours, plus the colour a new shulker saves (undyed), key
 * {@code default}.</li>
 * <li>{@code boat_type}: {@code BoatEntity.Type}, the name a boat saves under {@code Type}.</li>
 * <li>{@code horse_coat}: every colour × markings, packed as {@code HorseEntity} packs its
 * {@code Variant} (colour in the low byte, markings in the next one).</li>
 * <li>{@code tropical_fish_named}, {@code tropical_fish_all}: the 22 common fish of the game (named
 * from 1.13.1), and every shape × pattern × colours its renderer draws, packed as the game saves them;
 * {@link TropicalFish} names them as the version can (D-57).</li>
 * <li>{@code fox_variant}, {@code panda_gene} (1.14): see {@link GameCalls#variantValues}.</li>
 * </ul>
 */
final class EntityVariants implements VariantValueSource {
    static final String REGISTRY = "registry:";
    /** Bound of the probes of the tropical fish shapes and patterns (a byte each in the packed value). */
    private static final int BYTE = 256;
    /** The colours of a horse coat, in the order of {@code HorseEntity}'s textures (the low byte). */
    private static final String[] HORSE_COLOURS = {"white", "creamy", "chestnut", "brown", "black", "gray",
        "darkbrown"};
    /** The markings of a horse coat, in the order of {@code HorseEntity}'s marking textures (the next byte). */
    private static final String[] HORSE_MARKINGS = {"none", "white", "white_field", "white_dots", "black_dots"};

    private final World world;
    /** Names the tropical fish variants, made on first use. */
    private TropicalFish fishes;

    EntityVariants(World world) {
        this.world = world;
    }

    @Override
    public List<DiscoveredValue> values(String source) {
        if (source.startsWith(REGISTRY)) {
            return registry(source.substring(REGISTRY.length()));
        }
        List<DiscoveredValue> values = new ArrayList<DiscoveredValue>();
        if ("dye_color".equals(source)) {
            for (DyeColor color : DyeColor.values()) {
                values.add(new DiscoveredValue(color.getId() + "b", color.getKey()));
            }
        } else if ("shulker_color".equals(source)) {
            values.addAll(values("dye_color"));
            values.add(new DiscoveredValue(undyedShulker(), "default"));
        } else if ("boat_type".equals(source)) {
            for (BoatEntity.Type type : BoatEntity.Type.values()) {
                values.add(new DiscoveredValue(type.getKey(), type.getKey()));
            }
        } else if ("horse_coat".equals(source)) {
            for (int color = 0; color < HORSE_COLOURS.length; color++) {
                for (int markings = 0; markings < HORSE_MARKINGS.length; markings++) {
                    values.add(new DiscoveredValue(Integer.toString(color & 0xFF | markings << 8 & 0xFF00),
                            HORSE_COLOURS[color] + "-" + HORSE_MARKINGS[markings]));
                }
            }
        } else if ("tropical_fish_named".equals(source)) {
            // TropicalFishEntity.COMMON_VARIANTS: the 22 fish the game names (from 1.13.1).
            for (int packed : TropicalFishAccessor.mas$commonVariants()) {
                values.add(fish(packed));
            }
        } else if ("tropical_fish_all".equals(source)) {
            // The shapes and patterns the renderer draws: the game clamps the shape byte to 1 and the
            // pattern byte to 5, so a value past the bound draws the last one again.
            for (int shape = 0; shape < BYTE && fishes().drawsShape(shape); shape++) {
                String previous = null;
                for (int pattern = 0; pattern < BYTE; pattern++) {
                    String name = fishes().patternName(shape | pattern << 8);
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
        } else {
            List<DiscoveredValue> versionValues = GameCalls.variantValues(source);
            if (versionValues == null) {
                throw new IllegalArgumentException("the legacy-1.13-1.14 agent has no variant source \"" + source
                        + "\"");
            }
            values.addAll(versionValues);
        }
        return values;
    }

    private static List<DiscoveredValue> registry(String name) {
        Identifier id = VariantProps.identifier(name);
        if (id == null) {
            throw new IllegalArgumentException("\"" + name + "\" is not a registry identifier");
        }
        List<Identifier> keys = GameRegistries.registryKeys(id);
        if (keys == null) {
            // Every registry the catalog of a version names exists in it: a missing one is a catalog defect.
            throw new IllegalArgumentException("this version has no built-in registry " + id);
        }
        List<DiscoveredValue> values = new ArrayList<DiscoveredValue>();
        for (Identifier key : keys) {
            values.add(new DiscoveredValue(key.toString(), null));
        }
        return values;
    }

    private TropicalFish fishes() {
        if (fishes == null) {
            fishes = new TropicalFish(world);
        }
        return fishes;
    }

    private DiscoveredValue fish(int packed) {
        TropicalFish names = fishes();
        return new DiscoveredValue(Integer.toString(packed), names.patternName(packed) + "-"
                + names.baseColor(packed) + "-" + names.patternColor(packed));
    }

    /** The {@code Color} a shulker created by the game saves before any dye: the undyed shulker. */
    private String undyedShulker() {
        ShulkerEntity shulker = EntityType.SHULKER.create(world);
        if (shulker == null) {
            throw new IllegalStateException("the game refused to create a shulker");
        }
        try {
            NbtElement color = shulker.writeNbtWithoutId(new NbtCompound()).get("Color");
            if (!(color instanceof NbtByte)) {
                throw new IllegalStateException("a new shulker saves no Color byte (" + color + ")");
            }
            return color.toString();
        } finally {
            shulker.remove();
        }
    }
}
