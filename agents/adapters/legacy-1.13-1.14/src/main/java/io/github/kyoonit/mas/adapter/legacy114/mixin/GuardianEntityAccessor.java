package io.github.kyoonit.mas.adapter.legacy114.mixin;

import net.minecraft.entity.living.mob.monster.GuardianEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The tail angle of a guardian, which its constructor draws at random and its model reads: an entity
 * portrait sets it to 0 so that a guardian is drawn the same way every time (I-1: still the game's
 * model, only a value it would otherwise pick by chance is fixed).
 */
@Mixin(GuardianEntity.class)
public interface GuardianEntityAccessor {
    @Accessor("tailAngle")
    void mas$setTailAngle(float angle);

    @Accessor("prevTailAngle")
    void mas$setPrevTailAngle(float angle);
}
