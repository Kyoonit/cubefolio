package io.github.kyoonit.mas.adapter.fabric1205.mixin;

import io.github.kyoonit.mas.adapter.fabric1205.AgentHooks;
import net.minecraft.client.model.GuardianModel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.monster.Guardian;
import net.minecraft.world.phys.Vec3;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * A guardian's eye looks at the camera entity ({@code GuardianModel.setupAnim}: its height decides
 * whether the eye sits high or low, its side moves the eye left or right). In the studio that is the
 * player of the studio world, whose place depends on the world each version and each new instance
 * generates, so two versions with the same textures would draw two eyes (D-163, found in the 26.x
 * agent; the same code in 1.20.5 to 1.21.1). While the studio draws, the eye looks at a point straight
 * ahead of the guardian at its own eye height, as the game draws it for a player standing in front of
 * it: eye centred, low position. The game's own computation runs on that point; only the point it
 * looks at is fixed (D-115). The guardian's own eye position is read by a call on {@code Guardian},
 * not on {@code Entity}: only the watcher's call is redirected.
 */
@Mixin(GuardianModel.class)
abstract class GuardianEyeMixin {
    @Redirect(method = "setupAnim(Lnet/minecraft/world/entity/monster/Guardian;FFFFF)V", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/world/entity/Entity;getEyePosition(F)Lnet/minecraft/world/phys/Vec3;"))
    private Vec3 mas$lookStraightAhead(Entity watched, float partialTick, Guardian guardian, float limbSwing,
            float limbSwingAmount, float ageInTicks, float headYaw, float headPitch) {
        if (!AgentHooks.studioDrawing()) {
            return watched.getEyePosition(partialTick);
        }
        Vec3 eye = guardian.getEyePosition(partialTick);
        Vec3 look = guardian.getViewVector(partialTick);
        return new Vec3(eye.x + look.x, eye.y, eye.z + look.z);
    }
}
