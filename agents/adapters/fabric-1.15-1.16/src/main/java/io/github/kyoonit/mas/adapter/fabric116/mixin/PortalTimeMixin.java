package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.Util;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The end portal and the end gateway of 1.16.5 move their star layers with the computer's clock
 * ({@code Util.getMillis() % 800000} in the texture matrix that each {@code PortalTexturingStateShard}
 * sets, in the lambda the compiler names {@code method_23557}). While the studio draws, that clock
 * reads 0: the portal of instant 0 in every pass and every session.
 */
@Mixin(targets = "net.minecraft.client.renderer.RenderStateShard$PortalTexturingStateShard")
abstract class PortalTimeMixin {
    @Redirect(method = "method_23557(I)V", at = @At(value = "INVOKE", target = "Lnet/minecraft/Util;getMillis()J"))
    private static long mas$frozenPortal() {
        return AgentHooks.studioDrawing() ? 0L : Util.getMillis();
    }
}
