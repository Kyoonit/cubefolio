package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.render.texture.ClockSprite;
import org.objectweb.asm.Opcodes;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Before 1.5 the clock is drawn by code: each tick turns its dial towards the world's time of day,
 * then draws it into the item atlas. During a studio session the dial's angle is held at 0, noon
 * (the studio's time, D-115; the 1.5.2 agent's clock frame 0): the game's drawing code runs
 * unchanged with that angle.
 */
@Mixin(ClockSprite.class)
public abstract class ClockSpriteMixin {
    @Shadow
    private double angle;

    @Redirect(method = "tick", at = @At(value = "FIELD", opcode = Opcodes.PUTFIELD,
            target = "Lnet/minecraft/client/render/texture/ClockSprite;angle:D"))
    private void mas$angle(ClockSprite self, double value) {
        this.angle = Hooks.clockAngle(value);
    }
}
