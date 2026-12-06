package io.github.kyoonit.mas.adapter.legacy17.mixin;

import io.github.kyoonit.mas.adapter.legacy17.Hooks;
import net.minecraft.server.MinecraftServer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * The server of 1.7.10 has no task queue (1.8 added {@code executeTask}): the studio's work for the
 * server thread (difficulty, game rules, time, weather) runs at the head of a server tick.
 */
@Mixin(MinecraftServer.class)
public abstract class MinecraftServerMixin {
    @Inject(method = "tick()V", at = @At("HEAD"))
    private void mas$serverTasks(CallbackInfo ci) {
        Hooks.serverTick();
    }
}
