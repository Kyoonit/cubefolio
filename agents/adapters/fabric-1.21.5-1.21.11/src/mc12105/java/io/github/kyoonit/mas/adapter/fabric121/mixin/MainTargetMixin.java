package io.github.kyoonit.mas.adapter.fabric121.mixin;

import com.mojang.blaze3d.pipeline.RenderTarget;
import io.github.kyoonit.mas.adapter.fabric121.render.GpuCalls;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * 1.21.5 only: while the studio draws a scene, the game's main render target is the studio's target,
 * so that the game's render types (which draw into {@code Minecraft#getMainRenderTarget}) draw the
 * scene there, as 1.21.6 and later do through their output override. The game's own frames are
 * untouched: the override is set only around a scene, on the render thread.
 */
@Mixin(Minecraft.class)
abstract class MainTargetMixin {
    @Inject(method = "getMainRenderTarget", at = @At("HEAD"), cancellable = true)
    private void mas$studioTarget(CallbackInfoReturnable<RenderTarget> result) {
        RenderTarget studio = GpuCalls.mainTargetOverride();
        if (studio != null) {
            result.setReturnValue(studio);
        }
    }
}
