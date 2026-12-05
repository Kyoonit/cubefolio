package io.github.kyoonit.mas.adapter.fabric1205.mixin;

import net.minecraft.world.entity.monster.Guardian;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** A guardian's tail starts its sway at a random phase (its constructor): the portrait sets phase 0. */
@Mixin(Guardian.class)
public interface GuardianAccessor {
    @Accessor("clientSideTailAnimation")
    void mas$setTailAnimation(float value);

    @Accessor("clientSideTailAnimationO")
    void mas$setTailAnimationO(float value);
}
