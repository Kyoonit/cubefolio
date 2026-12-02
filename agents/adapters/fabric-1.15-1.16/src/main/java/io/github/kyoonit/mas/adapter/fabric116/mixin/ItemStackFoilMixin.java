package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.world.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * {@code glint: off} (the default of a render): while the studio draws a pass that asks for no
 * glint, no stack has the enchantment glint, whatever its enchantments or its item (enchanted book,
 * golden apple, potion, nether star…). The glint the game would draw is kept for {@code glint: frozen}.
 */
@Mixin(ItemStack.class)
abstract class ItemStackFoilMixin {
    @Inject(method = "hasFoil", at = @At("HEAD"), cancellable = true)
    private void mas$noFoil(CallbackInfoReturnable<Boolean> cir) {
        if (AgentHooks.glintSuppressed()) {
            cir.setReturnValue(Boolean.FALSE);
        }
    }
}
