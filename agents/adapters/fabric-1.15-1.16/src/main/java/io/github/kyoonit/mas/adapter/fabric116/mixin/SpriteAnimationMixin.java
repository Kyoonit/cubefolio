package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Animated textures show their first frame while the agent is active (RENDERING_GUIDE.md, section
 * 10: "image 0"), so both passes of a render and two sessions draw the same pixels. In 1.16.5 the
 * atlas uploads the first frame of each animated sprite when it is loaded
 * ({@code uploadFirstFrame}), and on each game tick {@code cycleFrames} moves the sprite to its next
 * frame (or blends two frames of an interpolated sprite) and uploads it: here it never moves. The
 * agent is activated by the client entry point, before any atlas is loaded and any tick is run.
 */
@Mixin(TextureAtlasSprite.class)
public abstract class SpriteAnimationMixin {
    @Inject(method = "cycleFrames", at = @At("HEAD"), cancellable = true)
    private void mas$firstFrame(CallbackInfo ci) {
        if (AgentHooks.isActive()) {
            ci.cancel();
        }
    }
}
