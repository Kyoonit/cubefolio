package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import com.mojang.blaze3d.platform.FramerateLimitTracker;
import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * No inactivity throttle while the agent is active: nobody touches the studio window, so the game
 * would otherwise fall to 30 frames per second after one minute, 10 after ten minutes or when the
 * window is minimised, and the render jobs (a few frames each) would slow down accordingly. The
 * user's own limit ({@code maxFps}) and the game's menu limit still apply, as in
 * {@code getFramerateLimit} without its inactivity branches (1.21.2 to 1.21.4 have no throttle
 * reason yet). Nothing is written in the options.
 */
@Mixin(FramerateLimitTracker.class)
public abstract class FramerateLimitTrackerMixin {
    @Shadow
    private int framerateLimit;

    @Shadow
    @Final
    private Minecraft minecraft;

    @Inject(method = "getFramerateLimit", at = @At("HEAD"), cancellable = true)
    private void mas$noThrottle(CallbackInfoReturnable<Integer> cir) {
        if (AgentHooks.isActive()) {
            boolean inGame = minecraft.level != null || minecraft.screen == null && minecraft.getOverlay() == null;
            cir.setReturnValue(inGame ? framerateLimit : 60);
        }
    }
}
