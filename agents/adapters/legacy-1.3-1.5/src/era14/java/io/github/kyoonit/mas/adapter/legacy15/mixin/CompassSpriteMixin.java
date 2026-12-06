package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Atlases;
import net.minecraft.client.render.texture.CompassSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The 1.4 compass draws its needle in {@code CompassSprite.tick(x, z, yaw, findSpawn, setAngle)}
 * (static since the item frame, 1.4.2), at the angle it computes from the world's spawn. While
 * {@link Atlases} draws the fixed frame of a session, the game's needle drawing gets angle π, the
 * compass at rest of the 1.5 agent (its frame 16) and of 1.9 and later. Otherwise the game's angle.
 */
@Mixin(CompassSprite.class)
public abstract class CompassSpriteMixin {
    @Redirect(method = "tick(DDDZZ)V", at = @At(value = "INVOKE", target = "Ljava/lang/Math;sin(D)D"))
    private static double mas$sin(double angle) {
        return Atlases.compassSin(angle);
    }

    @Redirect(method = "tick(DDDZZ)V", at = @At(value = "INVOKE", target = "Ljava/lang/Math;cos(D)D"))
    private static double mas$cos(double angle) {
        return Atlases.compassCos(angle);
    }
}
