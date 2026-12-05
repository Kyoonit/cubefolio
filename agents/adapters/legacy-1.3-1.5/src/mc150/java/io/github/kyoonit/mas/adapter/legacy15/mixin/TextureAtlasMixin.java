package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Hooks;
import java.util.List;
import net.minecraft.client.render.texture.CompassSprite;
import net.minecraft.client.render.texture.TextureAtlas;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Animated textures stay on one frame for the whole session (D-11, risk R-07): each atlas (1.5.2
 * has one for blocks, {@code terrain}, and one for items) is built with frame 0 of every animation
 * and never advanced. This covers water, lava, fire, portal and the clock (frame 0, noon). The
 * compass is the one exception: right after each stitch it is moved to its frame at rest, the needle
 * that 1.9 and later show for a compass nobody holds ({@link CompassSpriteMixin}, D-115).
 */
@Mixin(TextureAtlas.class)
public abstract class TextureAtlasMixin {
    @Shadow
    @Final
    private List<Object> animatedSprites;

    @Inject(method = "tick", at = @At("HEAD"), cancellable = true)
    private void mas$freeze(CallbackInfo ci) {
        if (Hooks.freezeAnimations()) {
            ci.cancel();
        }
    }

    @Inject(method = "reload", at = @At("TAIL"))
    private void mas$compassAtRest(CallbackInfo ci) {
        if (!Hooks.freezeAnimations()) {
            return;
        }
        for (Object sprite : this.animatedSprites) {
            if (sprite instanceof CompassSprite) {
                // CompassSprite.tick copies the frame into the atlas's pixels, which the game uploads
                // (Texture.transferFromTexture, then TextureManager.getTextureId's load).
                ((CompassSprite) sprite).tick();
            }
        }
    }
}
