package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.render.texture.FireSprite;
import net.minecraft.client.render.texture.LavaSideSprite;
import net.minecraft.client.render.texture.LavaSprite;
import net.minecraft.client.render.texture.WaterSideSprite;
import net.minecraft.client.render.texture.WaterSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Water, lava and fire are drawn by code before 1.5, tick after tick, with {@code Math.random()}.
 * While the agent computes the frame a studio session shows ({@code AnimatedTextures}), their random
 * numbers come from a seeded source, so that the frame is the same in every session; at any other
 * time they are the game's.
 */
@Mixin({WaterSprite.class, WaterSideSprite.class, LavaSprite.class, LavaSideSprite.class, FireSprite.class})
public abstract class ProceduralTextureMixin {
    @Redirect(method = "tick", at = @At(value = "INVOKE", target = "Ljava/lang/Math;random()D"))
    private double mas$random() {
        return Hooks.textureRandom();
    }
}
