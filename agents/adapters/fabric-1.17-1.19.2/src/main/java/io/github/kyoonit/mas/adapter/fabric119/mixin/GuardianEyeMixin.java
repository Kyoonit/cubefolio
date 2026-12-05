package io.github.kyoonit.mas.adapter.fabric119.mixin;

import io.github.kyoonit.mas.adapter.fabric119.AgentHooks;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.GuardianModel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.monster.Guardian;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The guardian's eye (and the elder guardian's, same model) looks at the camera entity:
 * {@code GuardianModel.setupAnim} reads {@code Minecraft.getCameraEntity()}, the studio world's
 * player, whose place depends on the world each version generates. Two versions with the same files
 * would draw two eyes (found on 26.x in wave U4, D-163). While the studio draws, the eye looks at a
 * viewer at its own eye height straight ahead, as the game draws it for a player in front of the
 * guardian: the guardian itself is given as that viewer, so the height difference is 0 (eye low)
 * and the sideways offset is 0 (eye centred), the state the 26.x agent fixes since render revision
 * 2 (D-115).
 */
@Mixin(GuardianModel.class)
abstract class GuardianEyeMixin {
    @Redirect(method = "setupAnim(Lnet/minecraft/world/entity/monster/Guardian;FFFFF)V", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/Minecraft;getCameraEntity()Lnet/minecraft/world/entity/Entity;"))
    private Entity mas$straightAhead(Minecraft mc, Guardian guardian, float limbSwing, float limbSwingAmount,
            float ageInTicks, float netHeadYaw, float headPitch) {
        return AgentHooks.studioDrawing() ? guardian : mc.getCameraEntity();
    }
}
