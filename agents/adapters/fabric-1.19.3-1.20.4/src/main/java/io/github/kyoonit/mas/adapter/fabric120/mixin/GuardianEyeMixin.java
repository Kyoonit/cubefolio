package io.github.kyoonit.mas.adapter.fabric120.mixin;

import io.github.kyoonit.mas.adapter.fabric120.AgentHooks;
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
 * generates: the same version drew the same eye twice, two versions with the same textures did not
 * (D-163, found in the 26.x agent, the same in this family). While the studio draws, the eye looks
 * at a point straight ahead of the guardian at its own eye height, as the game draws it for a player
 * standing in front of it: eye centred, low position. The game's own computation runs on that point;
 * only the point it looks at is fixed (D-115).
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
