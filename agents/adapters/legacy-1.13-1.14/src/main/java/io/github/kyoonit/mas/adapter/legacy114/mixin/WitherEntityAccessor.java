package io.github.kyoonit.mas.adapter.legacy114.mixin;

import net.minecraft.entity.living.mob.monster.boss.WitherEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The absolute yaw of the wither's two side heads, which only its tick sets (they look at their
 * targets). The model turns each side head by this yaw minus the body's: an entity portrait sets it
 * to the body's yaw, so that the side heads look the way the body faces from every camera, as they
 * do on a wither that has no target (I-1: still the game's model, the value is a pose).
 */
@Mixin(WitherEntity.class)
public interface WitherEntityAccessor {
    @Accessor("sideHeadYaws")
    float[] mas$sideHeadYaws();
}
