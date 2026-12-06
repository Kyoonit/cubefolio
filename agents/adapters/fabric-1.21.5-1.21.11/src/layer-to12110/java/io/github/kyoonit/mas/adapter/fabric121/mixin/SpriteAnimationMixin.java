package io.github.kyoonit.mas.adapter.fabric121.mixin;

import io.github.kyoonit.mas.adapter.fabric121.AgentHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Animated textures show their first frame while the agent is active (RENDERING_GUIDE.md, section
 * 10: "image 0"), so both passes of a render and two sessions draw the same pixels. In 1.21.5 to
 * 1.21.10 the atlas uploads the first frame of each animated sprite when it is loaded, and on each
 * game tick the sprite's ticker moves to the next frame and uploads it: here the ticker never moves
 * (1.21.11 replaced the ticker by an animation state: mc12111's mixin). The agent is activated by the
 * client entry point, before any atlas is loaded and any tick is run. The handler takes none of the
 * method's arguments, which differ between these versions.
 */
@Mixin(targets = "net.minecraft.client.renderer.texture.SpriteContents$Ticker")
public abstract class SpriteAnimationMixin {
    @Inject(method = "tickAndUpload", at = @At("HEAD"), cancellable = true)
    private void mas$firstFrame(CallbackInfo ci) {
        if (AgentHooks.isActive()) {
            ci.cancel();
        }
    }
}
