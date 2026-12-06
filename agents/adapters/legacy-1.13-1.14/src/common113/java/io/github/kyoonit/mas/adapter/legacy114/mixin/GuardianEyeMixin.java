package io.github.kyoonit.mas.adapter.legacy114.mixin;

import io.github.kyoonit.mas.adapter.legacy114.Hooks;
import net.minecraft.client.render.model.entity.GuardianModel;
import net.minecraft.entity.Entity;
import net.minecraft.util.math.Vec3d;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * A guardian's eye follows a viewer: {@code GuardianModel.setupAnimation} raises or lowers it and moves
 * it sideways from where the camera entity's eyes are (or its laser target's, which a portrait never
 * has) against the guardian's own. The camera entity is the studio world's player, whose place
 * depends on the world each version creates (the server puts a new player at random within the spawn
 * radius): the eye would move from one version to the next while no file of the guardian changed
 * (D-163). While the studio draws, the viewer stands straight ahead of the guardian at its own eye
 * height: the game then computes the eye centred and low itself, the state of {@code fabric-26} and
 * {@code fabric-1.15-1.16} (D-115: a fixed state, independent of the world and of the player).
 * Outside the studio, the game's own call. Minecraft 1.13 to 1.13.2 (src/common113, D-57).
 */
@Mixin(GuardianModel.class)
abstract class GuardianEyeMixin {
    @Redirect(method = "setupAnimation(FFFFFFLnet/minecraft/entity/Entity;)V", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/entity/Entity;getEyePosition(F)Lnet/minecraft/util/math/Vec3d;", ordinal = 0))
    private Vec3d mas$viewerEyes(Entity viewer, float tickDelta, float walkAnimationProgress,
            float walkAnimationSpeed, float bob, float yaw, float pitch, float scale, Entity guardian) {
        if (!Hooks.studioDrawing()) {
            return viewer.getEyePosition(tickDelta);
        }
        return Hooks.viewerAhead(guardian);
    }
}
