package io.github.kyoonit.mas.adapter.fabric120.mixin;

import io.github.kyoonit.mas.adapter.fabric120.AgentHooks;
import net.minecraft.Util;
import net.minecraft.client.renderer.RenderStateShard;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * {@code glint: frozen} (entity portraits, and icons that ask for it): the enchantment glint moves
 * with the clock, its texture offset being {@code Util.getMillis() × 8} in 1.19.3 and
 * {@code Util.getMillis() × glintSpeed × 8} from 1.19.4 on ({@code RenderStateShard.setupGlintTexturing}).
 * While such a pass is drawn, the clock it reads is 0: the glint the game draws at instant 0, the
 * same in both passes and on every run, in every version of the family. (Wave 05 set the glint speed
 * option to 0 instead, which gives the same offset, 0, but does not exist in 1.19.3.)
 */
@Mixin(RenderStateShard.class)
abstract class GlintClockMixin {
    @Redirect(method = "setupGlintTexturing", at = @At(value = "INVOKE", target = "Lnet/minecraft/Util;getMillis()J"))
    private static long mas$glintAtInstantZero() {
        return AgentHooks.glintClockStopped() ? 0L : Util.getMillis();
    }
}
