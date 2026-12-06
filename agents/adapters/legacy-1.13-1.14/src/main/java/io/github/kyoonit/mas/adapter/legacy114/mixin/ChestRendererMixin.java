package io.github.kyoonit.mas.adapter.legacy114.mixin;

import io.github.kyoonit.mas.adapter.legacy114.Hooks;
import net.minecraft.client.render.block.entity.ChestRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The chest renderer picks the Christmas texture from the calendar (24 to 26 December): during a
 * studio session it always draws the ordinary chest, so that a render does not depend on the date.
 * In 1.13 and 1.14 the flag is read where the renderer picks its model and texture
 * ({@code getModelAndBindTexture}), not in {@code render} as in 1.12.
 */
@Mixin(ChestRenderer.class)
public abstract class ChestRendererMixin {
    @Shadow
    private boolean isChristmas;

    @Redirect(method = "getModelAndBindTexture", at = @At(value = "FIELD",
            target = "Lnet/minecraft/client/render/block/entity/ChestRenderer;isChristmas:Z"))
    private boolean mas$christmas(ChestRenderer<?> self) {
        return Hooks.christmas(isChristmas);
    }
}
