package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.client.renderer.blockentity.BannerRenderer;
import net.minecraft.world.level.Level;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * A placed banner sways with its level's game time, which runs on even while the studio's day is
 * frozen. A block view of a banner needs that level (a wall banner is told from a standing one by
 * its block state, which the renderer reads only when the block entity has a level), so while the
 * studio draws, the time the banner renderer reads is instant 0.
 */
@Mixin(BannerRenderer.class)
abstract class BannerTimeMixin {
    @Redirect(method = "render", at = @At(value = "INVOKE", target = "Lnet/minecraft/world/level/Level;getGameTime()J"))
    private long mas$frozenSway(Level level) {
        return AgentHooks.studioDrawing() ? 0L : level.getGameTime();
    }
}
