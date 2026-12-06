package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
import net.minecraft.client.renderer.item.properties.numeric.NeedleDirectionHelper;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * The needle of the compass and of the recovery compass, and the dial of the clock, follow the
 * world: the player's position and look, the world spawn, the last death, the time of day, and a
 * wobble that moves with every game tick. Rendered with the studio's player, the compass would
 * change with the studio world, the session and the version, and an update would show it as
 * modified while its texture is the same (COMP-02, D-115).
 *
 * <p>While the studio drives the game, every needle property of 1.21.4's item model definitions
 * ({@link NeedleDirectionHelper#get}, the parent of {@code CompassAngleState} and {@code Time}) gives
 * 0, the value the game itself gives an item nobody holds (no owner, no item frame): compass and
 * recovery compass at rest ({@code compass_16}, {@code recovery_compass_16}), clock at noon
 * ({@code clock_00}). Same rule as the 1.21.11 and 26.x agents.
 */
@Mixin(NeedleDirectionHelper.class)
abstract class NeedleRestMixin {
    @Inject(method = "get", at = @At("HEAD"), cancellable = true)
    private void mas$needleAtRest(CallbackInfoReturnable<Float> result) {
        if (AgentHooks.isActive()) {
            result.setReturnValue(0.0F);
        }
    }
}
