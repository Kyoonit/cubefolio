package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Atlases;
import net.minecraft.client.render.texture.CompassSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The 1.3 compass draws its needle in {@code CompassSprite.tick()}, at the angle it computes from the
 * player's place and the world's spawn. While {@link Atlases} draws the fixed frame of a session,
 * the game's needle drawing gets angle π, the compass at rest of the 1.4 and 1.5 agents and of 1.9
 * and later. Otherwise the game's angle.
 */
@Mixin(CompassSprite.class)
public abstract class CompassSpriteMixin {
    @Redirect(method = "tick()V", at = @At(value = "INVOKE", target = "Ljava/lang/Math;sin(D)D"))
    private double mas$sin(double angle) {
        return Atlases.compassSin(angle);
    }

    @Redirect(method = "tick()V", at = @At(value = "INVOKE", target = "Ljava/lang/Math;cos(D)D"))
    private double mas$cos(double angle) {
        return Atlases.compassCos(angle);
    }
}
