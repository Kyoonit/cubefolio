package io.github.kyoonit.mas.adapter.legacy112.mixin;

import io.github.kyoonit.mas.adapter.legacy112.Hooks;
import net.minecraft.client.render.block.entity.ChestRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The chest renderer picks the Christmas texture from the calendar (24 to 26 December): during a
 * studio session it always draws the ordinary chest, so that a render does not depend on the date.
 * Before 1.12 the renderer's method has no alpha argument:
 * {@code render(ChestBlockEntity, double, double, double, float, int)}.
 */
@Mixin(ChestRenderer.class)
public abstract class ChestRendererMixin {
    @Shadow
    private boolean isChristmas;

    @Redirect(method = "render(Lnet/minecraft/block/entity/ChestBlockEntity;DDDFI)V", at = @At(value = "FIELD",
            target = "Lnet/minecraft/client/render/block/entity/ChestRenderer;isChristmas:Z"))
    private boolean mas$christmas(ChestRenderer self) {
        return Hooks.christmas(isChristmas);
    }
}
