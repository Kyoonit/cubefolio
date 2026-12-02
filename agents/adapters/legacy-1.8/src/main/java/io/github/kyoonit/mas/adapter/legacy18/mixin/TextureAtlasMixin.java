package io.github.kyoonit.mas.adapter.legacy18.mixin;

import io.github.kyoonit.mas.adapter.legacy18.Hooks;
import java.util.List;
import net.minecraft.client.render.platform.GlStateManager;
import net.minecraft.client.render.texture.CompassSprite;
import net.minecraft.client.render.texture.TextureAtlas;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import net.minecraft.client.resource.manager.ResourceManager;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Animated textures stay on one frame for the whole session (D-11, risk R-07): the atlas is
 * uploaded with frame 0 of every animation and never advanced. This covers water, lava, fire,
 * portal, prismarine and the clock (frame 0, noon). The compass is the one exception: right after
 * each stitch it is moved to its frame at rest, the needle that 1.9 and later show for a compass
 * nobody holds ({@link CompassSpriteMixin}, D-115).
 */
@Mixin(TextureAtlas.class)
public abstract class TextureAtlasMixin {
    @Shadow
    @Final
    private List<TextureAtlasSprite> animatedSprites;

    @Inject(method = "tick", at = @At("HEAD"), cancellable = true)
    private void mas$freeze(CallbackInfo ci) {
        if (Hooks.freezeAnimations()) {
            ci.cancel();
        }
    }

    @Inject(method = "loadAndStitch", at = @At("TAIL"))
    private void mas$compassAtRest(ResourceManager resourceManager, CallbackInfo ci) {
        if (!Hooks.freezeAnimations()) {
            return;
        }
        boolean bound = false;
        for (TextureAtlasSprite sprite : this.animatedSprites) {
            if (sprite instanceof CompassSprite) {
                if (!bound) {
                    // The sprites upload into the bound texture, as in TextureAtlas.bindAndTick.
                    GlStateManager.bindTexture(((TextureAtlas) (Object) this).getGlId());
                    bound = true;
                }
                sprite.tick();
            }
        }
    }
}
