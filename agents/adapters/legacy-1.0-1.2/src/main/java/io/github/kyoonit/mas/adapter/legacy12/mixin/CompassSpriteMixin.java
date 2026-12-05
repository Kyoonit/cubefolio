package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.render.texture.CompassSprite;
import org.objectweb.asm.Opcodes;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Before 1.5 the compass is drawn by code: each tick turns the needle towards the world spawn as
 * the player sees it, then draws it into the item atlas. During a studio session the needle's
 * angle is held at π, the needle the game draws for a compass at rest (D-115, the picture the 1.5.2
 * and 1.8 agents show), whatever the world, the player or the dimension: the game's drawing code
 * runs unchanged with that angle.
 */
@Mixin(CompassSprite.class)
public abstract class CompassSpriteMixin {
    @Shadow
    private double angle;

    @Redirect(method = "tick", at = @At(value = "FIELD", opcode = Opcodes.PUTFIELD,
            target = "Lnet/minecraft/client/render/texture/CompassSprite;angle:D"))
    private void mas$angle(CompassSprite self, double value) {
        this.angle = Hooks.compassAngle(value);
    }
}
