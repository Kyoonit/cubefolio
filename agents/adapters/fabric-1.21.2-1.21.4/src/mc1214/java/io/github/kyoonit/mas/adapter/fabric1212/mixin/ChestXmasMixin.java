package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
import net.minecraft.client.renderer.blockentity.ChestRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * 1.21.4 asks {@code ChestRenderer.xmasTextures()} (the computer's calendar, 24 to 26 December) in
 * two places: the chest renderer's own flag, and the special block models that
 * {@code SpecialModelRenderers.createBlockRenderers} builds, through which the game draws a chest
 * held as a block (the chest of a minecart). While the agent is active the answer is always the
 * ordinary chest, as in the 1.21.11 agent; the chest renderer's choice is also cut in the shared
 * ChristmasChestMixin, and the chest items in LocalTimeMixin.
 */
@Mixin(ChestRenderer.class)
abstract class ChestXmasMixin {
    @Inject(method = "xmasTextures", at = @At("HEAD"), cancellable = true)
    private static void mas$noChristmasChest(CallbackInfoReturnable<Boolean> result) {
        if (AgentHooks.isActive()) {
            result.setReturnValue(false);
        }
    }
}
