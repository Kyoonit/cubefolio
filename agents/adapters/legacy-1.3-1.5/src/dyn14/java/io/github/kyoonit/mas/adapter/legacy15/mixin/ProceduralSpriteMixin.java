package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Atlases;
import net.minecraft.client.render.texture.FireSprite;
import net.minecraft.client.render.texture.LavaSideSprite;
import net.minecraft.client.render.texture.LavaSprite;
import net.minecraft.client.render.texture.WaterSideSprite;
import net.minecraft.client.render.texture.WaterSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The random source of the water, lava and fire simulations: seeded while {@link Atlases} draws the
 * fixed frame of a session, {@code Math.random()} otherwise. (The portal's frames come from its own
 * {@code Random(100)}: already the same every time.)
 */
@Mixin({WaterSprite.class, WaterSideSprite.class, LavaSprite.class, LavaSideSprite.class, FireSprite.class})
public abstract class ProceduralSpriteMixin {
    @Redirect(method = "tick()V", at = @At(value = "INVOKE", target = "Ljava/lang/Math;random()D"))
    private double mas$random() {
        return Atlases.random();
    }
}
