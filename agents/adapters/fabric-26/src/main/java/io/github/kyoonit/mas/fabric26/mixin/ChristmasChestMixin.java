package io.github.kyoonit.mas.fabric26.mixin;

import io.github.kyoonit.mas.fabric26.AgentHooks;
import net.minecraft.client.renderer.blockentity.ChestRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * The game draws chests with the Christmas texture from 24 to 26 December, by the computer's
 * calendar: both the chest renderer and the block model property {@code is_xmas} (the game's built-in
 * chest models, {@code BuiltInBlockModels}) ask this method. A collection must not depend on the day it
 * was rendered, so while the agent is active the answer is always the ordinary chest, as the 1.8 agent
 * does. The chest and trapped chest items choose their texture by another clock read:
 * {@link LocalTimeMixin}.
 */
@Mixin(ChestRenderer.class)
abstract class ChristmasChestMixin {
    @Inject(method = "xmasTextures", at = @At("HEAD"), cancellable = true)
    private static void mas$noChristmasChest(CallbackInfoReturnable<Boolean> result) {
        if (AgentHooks.isActive()) {
            result.setReturnValue(false);
        }
    }
}
