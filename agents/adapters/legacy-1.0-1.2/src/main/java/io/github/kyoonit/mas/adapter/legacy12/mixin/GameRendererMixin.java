package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.GameRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Up to 1.2.5 the game opens its pause menu half a second after its window loses the focus, with no
 * option to turn it off (the later {@code pauseOnLostFocus}): a menu that would stop the studio world
 * and hold the studio's entry. During a session the game keeps running when the window is in the
 * background, as the engine's {@code pauseOnLostFocus:false} makes the later versions do.
 */
@Mixin(GameRenderer.class)
public abstract class GameRendererMixin {
    @Redirect(method = "render(F)V", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/Minecraft;pauseGame()V"))
    private void mas$pauseOnLostFocus(Minecraft minecraft) {
        if (Hooks.pauseOnLostFocus()) {
            minecraft.pauseGame();
        }
    }
}
