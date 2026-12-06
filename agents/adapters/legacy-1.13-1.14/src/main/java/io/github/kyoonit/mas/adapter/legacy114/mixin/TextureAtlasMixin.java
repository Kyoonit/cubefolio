package io.github.kyoonit.mas.adapter.legacy114.mixin;

import io.github.kyoonit.mas.adapter.legacy114.Hooks;
import net.minecraft.client.render.texture.TextureAtlas;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Animated textures stay on their first frame for the whole session (D-11, risk R-07): the atlas is
 * uploaded with frame 0 of every animation and never advanced. This covers water, lava, fire,
 * portal, prismarine, magma, kelp, seagrass, sea lantern. The compass and the clock are model
 * overrides since 1.9; the item scene resolves them without an entity, so the game gives them its
 * image at rest: angle 0 and time 0, as every family (D-115).
 */
@Mixin(TextureAtlas.class)
public abstract class TextureAtlasMixin {
    @Inject(method = "tick", at = @At("HEAD"), cancellable = true)
    private void mas$freeze(CallbackInfo ci) {
        if (Hooks.freezeAnimations()) {
            ci.cancel();
        }
    }
}
