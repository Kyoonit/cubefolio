package io.github.kyoonit.mas.adapter.legacy114.mixin;

import net.minecraft.entity.living.mob.water.TropicalFishEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The game's table of common tropical fish ({@code COMMON_VARIANTS}, packed variants), the fish it
 * spawns most often and, from 1.13.1, names. 1.13 keeps the table private; 1.13.1 made it public.
 */
@Mixin(TropicalFishEntity.class)
public interface TropicalFishAccessor {
    @Accessor("f_85866863")
    static int[] mas$commonVariants() {
        throw new AssertionError("replaced by the mixin");
    }
}
