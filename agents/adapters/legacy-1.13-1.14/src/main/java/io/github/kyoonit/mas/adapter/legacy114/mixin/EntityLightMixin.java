package io.github.kyoonit.mas.adapter.legacy114.mixin;

import io.github.kyoonit.mas.adapter.legacy114.Hooks;
import net.minecraft.entity.Entity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * In 1.13 and 1.14, several entity renderers read the light of the world at the entity's position:
 * {@code getBrightness()} scales the colour of the block that primed TNT and the block minecarts draw
 * ({@code renderDynamic(state, brightness)}), of the enderman's block and the iron golem's flower,
 * and the overlay of a hurt mob; {@code getLightLevel()} gives the lightmap coordinates. The
 * portrait entity stands at the studio spot, never added to the world, in a chunk that may not be
 * loaded (0 and black there), so the image would depend on the world and on the render distance.
 * While the studio draws, every entity has the light of the open sky by day, full: brightness 1 and
 * the lightmap coordinates {@code 15728880} (sky 15, block 15), the {@code FULL_BRIGHT} the newer
 * families give the entity renderer (D-115: a fixed state, independent of the world). The entities
 * that override these methods (blaze, magma cube, vex, wither, experience orb…) keep their own
 * values. Outside the studio, and for the integrated server's entities, the game's own.
 */
@Mixin(Entity.class)
abstract class EntityLightMixin {
    /** {@code LightmapTextureManager.FULL_BRIGHT} of the newer versions: sky light 15, block light 15. */
    private static final int MAS_FULL_BRIGHT = 15728880;

    /** A client entity while the studio draws (the integrated server's entities keep the game's values). */
    private boolean mas$portrait() {
        return Hooks.studioDrawing() && ((Entity) (Object) this).world.isClient;
    }

    @Inject(method = "getBrightness()F", at = @At("HEAD"), cancellable = true)
    private void mas$brightness(CallbackInfoReturnable<Float> cir) {
        if (mas$portrait()) {
            cir.setReturnValue(1.0F);
        }
    }

    @Inject(method = "getLightLevel()I", at = @At("HEAD"), cancellable = true)
    private void mas$lightLevel(CallbackInfoReturnable<Integer> cir) {
        if (mas$portrait()) {
            cir.setReturnValue(MAS_FULL_BRIGHT);
        }
    }
}
