package io.github.kyoonit.mas.adapter.legacy114;

import net.minecraft.entity.living.mob.water.TropicalFishEntity;
import net.minecraft.world.World;

/**
 * How the game names a packed tropical fish variant ({@code shape | pattern << 8 | base colour << 16 |
 * pattern colour << 24}), in 1.14 to 1.14.4 as from 1.13.1 (D-57): with the static helpers of
 * TropicalFishEntity, which 1.13.1 added with the fish type names
 * ({@code entity.minecraft.tropical_fish.type.kob}).
 */
final class TropicalFish {
    private static final String FISH_TYPE = "entity.minecraft.tropical_fish.type.";

    TropicalFish(World world) {
        // The static helpers need no fish.
    }

    /** Whether the renderer draws that shape: it clamps the shape byte to its last shape. */
    boolean drawsShape(int shape) {
        return TropicalFishEntity.m_37790506(shape) == shape;
    }

    /** The pattern's name, as the game names the fish type ({@code entity.minecraft.tropical_fish.type.kob}). */
    String patternName(int packed) {
        String key = TropicalFishEntity.m_10843917(packed);
        if (!key.startsWith(FISH_TYPE)) {
            throw new IllegalStateException("unexpected tropical fish type key " + key);
        }
        return key.substring(FISH_TYPE.length());
    }

    String baseColor(int packed) {
        return TropicalFishEntity.m_07739287(packed).getKey();
    }

    String patternColor(int packed) {
        return TropicalFishEntity.m_11471927(packed).getKey();
    }
}
