package io.github.kyoonit.mas.adapter.legacy112.mixin;

import io.github.kyoonit.mas.adapter.legacy112.Hooks;
import net.minecraft.client.render.block.entity.BannerRenderer;
import net.minecraft.world.World;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The banner renderer waves the cloth with the world time and tells a wall banner from a standing
 * one only when the block entity has a world. A studio render gives the banner the studio world and
 * draws it at time 0, so the cloth hangs the same way in every render. Before 1.12 the renderer's
 * method has no alpha argument: {@code render(BannerBlockEntity, double, double, double, float, int)}.
 */
@Mixin(BannerRenderer.class)
public abstract class BannerRendererMixin {
    @Redirect(method = "render(Lnet/minecraft/block/entity/BannerBlockEntity;DDDFI)V",
            at = @At(value = "INVOKE", target = "Lnet/minecraft/world/World;getTime()J"))
    private long mas$bannerTime(World world) {
        return Hooks.bannerTime(world.getTime());
    }
}
