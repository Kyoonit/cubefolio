package io.github.kyoonit.mas.adapter.fabric1205.mixin;

import io.github.kyoonit.mas.adapter.fabric1205.AgentHooks;
import net.minecraft.world.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * {@code glint: off} (the default of an inventory icon): in 1.20.5 to 1.21.1 every item renderer (models, and
 * the block entity item renderer of shields and tridents) asks {@code ItemStack.hasFoil()} whether
 * to draw the enchantment glint. While an icon asking for no glint is drawn, the answer is no.
 */
@Mixin(ItemStack.class)
abstract class ItemStackFoilMixin {
    @Inject(method = "hasFoil", at = @At("HEAD"), cancellable = true)
    private void mas$noGlint(CallbackInfoReturnable<Boolean> result) {
        if (AgentHooks.glintSuppressed()) {
            result.setReturnValue(false);
        }
    }
}
