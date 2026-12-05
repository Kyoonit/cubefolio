package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Hooks;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.GameRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Up to 1.3.2 the game opens its pause menu half a second after its window loses the focus, with no
 * option to turn it off ({@code pauseOnLostFocus} came with 1.4.2; the engine's
 * {@code pauseOnLostFocus:false} is ignored by 1.3): a menu that would pause the integrated server and
 * hold the studio. During a session the game keeps running when its window is in the background, as
 * the option makes 1.4.2 and later do (the legacy-1.0-1.2 agent does the same).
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
