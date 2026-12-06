package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Atlases;
import net.minecraft.client.render.texture.ClockSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The clock turns its dial by the angle it computes from the world's time: while {@link Atlases}
 * draws the fixed frame of a session, the game's dial drawing gets angle 0, noon (the frame 0 that
 * the 1.5 agent keeps). Otherwise the game's own angle.
 */
@Mixin(ClockSprite.class)
public abstract class ClockSpriteMixin {
    @Redirect(method = "tick()V", at = @At(value = "INVOKE", target = "Ljava/lang/Math;sin(D)D"))
    private double mas$sin(double angle) {
        return Atlases.clockSin(angle);
    }

    @Redirect(method = "tick()V", at = @At(value = "INVOKE", target = "Ljava/lang/Math;cos(D)D"))
    private double mas$cos(double angle) {
        return Atlases.clockCos(angle);
    }
}
