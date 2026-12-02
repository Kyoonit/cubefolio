package io.github.kyoonit.mas.adapter.fabric121.mixin;

import com.mojang.blaze3d.platform.FramerateLimitTracker;
import io.github.kyoonit.mas.adapter.fabric121.AgentHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * No inactivity throttle while the agent is active: nobody touches the studio window, so the game
 * would otherwise fall to 30 frames per second after one minute, 10 after ten minutes or when the
 * window is minimised, and the render jobs (a few frames each) would slow down accordingly. The
 * user's own limit ({@code maxFps}) still applies. Nothing is written in the options.
 */
@Mixin(FramerateLimitTracker.class)
public abstract class FramerateLimitTrackerMixin {
    @Inject(method = "getThrottleReason", at = @At("HEAD"), cancellable = true)
    private void mas$noThrottle(CallbackInfoReturnable<FramerateLimitTracker.FramerateThrottleReason> cir) {
        if (AgentHooks.isActive()) {
            cir.setReturnValue(FramerateLimitTracker.FramerateThrottleReason.NONE);
        }
    }
}
