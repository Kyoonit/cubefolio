package io.github.kyoonit.mas.adapter.legacy114;

import net.minecraft.entity.living.mob.water.TropicalFishEntity;
import net.minecraft.item.DyeColor;
import net.minecraft.resource.Identifier;
import net.minecraft.world.World;

/**
 * How 1.13 tells a packed tropical fish variant apart ({@code shape | pattern << 8 | base colour << 16 |
 * pattern colour << 24}) (D-57). 1.13 names no fish type (the names and the static helpers came with
 * 1.13.1) and reads the variant only through a fish: a fish of this world takes each variant, the
 * game's own getters clamp its shape and pick its pattern texture, and the pattern is named after that
 * texture ({@code textures/entity/fish/tropical_a_pattern_1.png} gives {@code a_pattern_1}). The colours
 * are the dye colours of the variant's two colour bytes, as the fish's private getters read them.
 */
final class TropicalFish {
    private static final String TEXTURE_PREFIX = "textures/entity/fish/tropical_";
    private static final String TEXTURE_SUFFIX = ".png";

    private final TropicalFishEntity fish;

    TropicalFish(World world) {
        this.fish = new TropicalFishEntity(world);
    }

    /** Whether the renderer draws that shape: the fish's shape getter clamps the shape byte to 1. */
    boolean drawsShape(int shape) {
        fish.setVariant(shape);
        return fish.m_35086981() == shape;
    }

    /** The pattern's name: the name of the pattern texture the game draws that variant with. */
    String patternName(int packed) {
        fish.setVariant(packed);
        Identifier texture = fish.m_37487871();
        String path = texture.getPath();
        if (!path.startsWith(TEXTURE_PREFIX) || !path.endsWith(TEXTURE_SUFFIX)) {
            throw new IllegalStateException("unexpected tropical fish pattern texture " + texture);
        }
        return path.substring(TEXTURE_PREFIX.length(), path.length() - TEXTURE_SUFFIX.length());
    }

    String baseColor(int packed) {
        return DyeColor.byId((packed & 0xFF0000) >> 16).getKey();
    }

    String patternColor(int packed) {
        return DyeColor.byId((packed & 0xFF000000) >> 24).getKey();
    }
}
