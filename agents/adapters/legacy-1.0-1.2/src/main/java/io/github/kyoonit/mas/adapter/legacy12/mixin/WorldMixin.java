package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.world.World;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Before 1.3 the world is ticked by the client, and there are no game rules: during a studio session
 * the world spawns no mob and its time of day is held at the studio's (the later doMobSpawning and
 * doDaylightCycle, set by code).
 */
@Mixin(World.class)
public abstract class WorldMixin {
    @Inject(method = "tick()V", at = @At("HEAD"))
    private void mas$tickStart(CallbackInfo ci) {
        Hooks.worldTickStart((World) (Object) this);
    }

    @Inject(method = "tick()V", at = @At("TAIL"))
    private void mas$tickEnd(CallbackInfo ci) {
        Hooks.worldTickEnd((World) (Object) this);
    }
}
