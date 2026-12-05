package io.github.kyoonit.mas.adapter.fabric119.mixin;

import io.github.kyoonit.mas.adapter.fabric119.AgentHooks;
import net.minecraft.Util;
import net.minecraft.client.renderer.RenderStateShard;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * {@code glint: frozen}: Minecraft 1.17 to 1.19.2 slides the enchantment glint with the computer's
 * clock ({@code Util.getMillis() * 8} in the texture matrix of {@code setupGlintTexturing}, for
 * items, armour and entities; these versions have no glint speed option yet). While the studio
 * draws, that clock reads 0, so the glint is the one of instant 0 in every pass and every session.
 */
@Mixin(RenderStateShard.class)
abstract class GlintTimeMixin {
    @Redirect(method = "setupGlintTexturing", at = @At(value = "INVOKE", target = "Lnet/minecraft/Util;getMillis()J"))
    private static long mas$frozenGlint() {
        return AgentHooks.studioDrawing() ? 0L : Util.getMillis();
    }
}
