package io.github.kyoonit.mas.adapter.fabric121.mixin;

import io.github.kyoonit.mas.adapter.fabric121.AgentHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Animated textures show their first frame while the agent is active (RENDERING_GUIDE.md, section
 * 10: "image 0"), so both passes of a render and two sessions draw the same pixels. The frame stays
 * marked dirty so the game keeps blitting that frame into its atlas.
 */
@Mixin(targets = "net.minecraft.client.renderer.texture.SpriteContents$AnimationState")
public abstract class SpriteAnimationMixin {
    @Shadow
    private int frame;
    @Shadow
    private int subFrame;
    @Shadow
    private boolean isDirty;

    @Inject(method = "tick", at = @At("HEAD"), cancellable = true)
    private void mas$firstFrame(CallbackInfo ci) {
        if (AgentHooks.isActive()) {
            frame = 0;
            subFrame = 0;
            isDirty = true;
            ci.cancel();
        }
    }
}
