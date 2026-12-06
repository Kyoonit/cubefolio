package io.github.kyoonit.mas.adapter.legacy114.mixin;

import io.github.kyoonit.mas.adapter.legacy114.Hooks;
import com.mojang.blaze3d.platform.GlStateManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** The studio draws a portrait under a canvas scale that shrinks the normals, so it turns normal
 * rescaling on for the pass (D-197). Some renderers turn it off inside the pass and draw on: the chest
 * minecart's cart comes after the chest, whose {@code ChestRenderer} turns it off at its end (the
 * spawner minecart of 1.8 after its caged mob likewise), and was lit with the shrunk normals, darker
 * than the game lights it in the world, where no such scale exists. While the game's entity render
 * call of a portrait runs ({@code Hooks.keepRescaleNormal()}), the game's
 * {@code disableRescaleNormal} is refused: the state stays on, in OpenGL and in the manager's cache
 * alike. Outside it, and for every other caller, the game's own call.
 * Minecraft 1.14 to 1.14.4 (source variant mc1140).
 */
@Mixin(GlStateManager.class)
abstract class RescaleNormalMixin {
    @Inject(method = "disableRescaleNormal()V", at = @At("HEAD"), cancellable = true)
    private static void mas$keepRescaleNormal(CallbackInfo ci) {
        if (Hooks.keepRescaleNormal()) {
            ci.cancel();
        }
    }
}
