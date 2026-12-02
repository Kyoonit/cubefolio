package io.github.kyoonit.mas.adapter.fabric116.mixin;

import net.minecraft.world.entity.monster.Guardian;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * A new guardian's tail starts at a random phase ({@code clientSideTailAnimation}); a portrait sets
 * it to 0 so that every session draws the same tail.
 */
@Mixin(Guardian.class)
public interface GuardianAccessor {
    @Accessor("clientSideTailAnimation")
    void mas$setTailAnimation(float value);

    @Accessor("clientSideTailAnimationO")
    void mas$setTailAnimationO(float value);
}
