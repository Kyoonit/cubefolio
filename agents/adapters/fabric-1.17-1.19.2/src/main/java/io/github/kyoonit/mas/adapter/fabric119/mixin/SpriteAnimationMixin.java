package io.github.kyoonit.mas.adapter.fabric119.mixin;

import io.github.kyoonit.mas.adapter.fabric119.AgentHooks;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Animated textures show their first frame while the agent is active (RENDERING_GUIDE.md, section
 * 10: "image 0"), so both passes of a render and two sessions draw the same pixels. In 1.17 to
 * 1.19.2 the atlas uploads the first frame of each animated sprite when it is loaded
 * ({@code TextureAtlasSprite.uploadFirstFrame}), and on each game tick the sprite's
 * {@code AnimatedTexture} ticker moves to the next frame (or blends two frames of an interpolated
 * sprite) and uploads it: here the ticker never moves. The agent is activated by the client entry
 * point, before any atlas is loaded and any tick is run.
 */
@Mixin(targets = "net.minecraft.client.renderer.texture.TextureAtlasSprite$AnimatedTexture")
public abstract class SpriteAnimationMixin {
    @Inject(method = "tick", at = @At("HEAD"), cancellable = true)
    private void mas$firstFrame(CallbackInfo ci) {
        if (AgentHooks.isActive()) {
            ci.cancel();
        }
    }
}
