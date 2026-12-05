package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.client.model.GuardianModel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.monster.Guardian;
import net.minecraft.world.phys.Vec3;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * A guardian's eye follows a viewer: {@code GuardianModel.setupAnim} raises or lowers it and moves it
 * sideways from where the camera entity's eyes are (or its attack target's, which a portrait never
 * has) against the guardian's own. The camera entity is the studio world's player, whose place
 * depends on the world each version creates (the server puts a new player at random within the spawn
 * radius): the eye moved from one version to the next while no file of the guardian changed (wave
 * U5, the defect D-163 found in {@code fabric-26}). While the studio draws, the viewer stands straight
 * ahead of the guardian at its own eye height, as the game draws it for a player in front of it: the
 * eye centred and low, the state {@code fabric-26}'s {@code EntityScene} gives (D-115: a fixed state,
 * independent of the world and of the player). The game computes the eye from that viewer itself.
 */
@Mixin(GuardianModel.class)
abstract class GuardianEyeMixin {
    @Redirect(method = "setupAnim(Lnet/minecraft/world/entity/monster/Guardian;FFFFF)V", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/world/entity/Entity;getEyePosition(F)Lnet/minecraft/world/phys/Vec3;",
            ordinal = 0))
    private Vec3 mas$viewerEyes(Entity viewer, float partialTick, Guardian guardian, float limbSwing,
            float limbSwingAmount, float ageInTicks, float headYaw, float headPitch) {
        if (!AgentHooks.studioDrawing()) {
            return viewer.getEyePosition(partialTick);
        }
        Vec3 eyes = guardian.getEyePosition(partialTick);
        Vec3 look = guardian.getViewVector(partialTick);
        return new Vec3(eyes.x + look.x, eyes.y, eyes.z + look.z);
    }
}
