package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.render.texture.DynamicTexture;
import net.minecraft.client.render.texture.TextureManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The texture manager ticks every dynamic texture (water, lava, fire, portal, compass, clock), then
 * uploads its pixels into the atlas. During a studio session the procedural ones keep the frame the
 * agent gave them ({@code AnimatedTextures}, D-115): only their tick is skipped, the game's own
 * upload still runs.
 */
@Mixin(TextureManager.class)
public abstract class TextureManagerMixin {
    @Redirect(method = "tick", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/render/texture/DynamicTexture;tick()V"))
    private void mas$tick(DynamicTexture texture) {
        Hooks.tickDynamicTexture(texture);
    }
}
