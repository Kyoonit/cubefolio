package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import com.mojang.blaze3d.pipeline.RenderTarget;
import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * While the studio draws a pass, the game's main render target is the canvas's target. From 1.21.2
 * every render type binds the main render target when it is drawn (the output state
 * {@code RenderStateShard.MAIN_TARGET}: {@code getMainRenderTarget().bindWrite(false)}; also the
 * fallback of the outline, translucent and item entity targets when Fabulous graphics are off), so
 * without this the scene would land in the game's window and the canvas would stay empty (1.20.1
 * and earlier had an empty main target state). Same rule as the 1.21.5 variant of the
 * fabric-1.21.5-1.21.11 agent. The game's own frames are untouched: the override is set only around
 * a pass, on the render thread.
 */
@Mixin(Minecraft.class)
abstract class MainTargetMixin {
    @Inject(method = "getMainRenderTarget", at = @At("HEAD"), cancellable = true)
    private void mas$studioTarget(CallbackInfoReturnable<RenderTarget> result) {
        RenderTarget studio = AgentHooks.studioTarget();
        if (studio != null) {
            result.setReturnValue(studio);
        }
    }
}
