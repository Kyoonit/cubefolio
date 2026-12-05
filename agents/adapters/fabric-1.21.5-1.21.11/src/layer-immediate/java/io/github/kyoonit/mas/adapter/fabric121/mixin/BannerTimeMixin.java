package io.github.kyoonit.mas.adapter.fabric121.mixin;

import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.adapter.fabric121.render.Draw;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.blockentity.BannerRenderer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.entity.BannerBlockEntity;
import net.minecraft.world.phys.Vec3;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * A banner of a block view waves at phase 0, as 1.21.9 and later draw it (their render state's
 * {@code phase} is set to 0, layer-submit's {@code Draw}). 1.21.5 to 1.21.8 derive the phase while
 * drawing, from the position and the game time ({@code floorMod(7x + 9y + 13z + time, 100)}), and the
 * game time runs even when the daylight cycle is stopped: while the studio draws, the banner reads
 * the time that brings its own position's term to 0. The game's own frames are untouched.
 */
@Mixin(BannerRenderer.class)
abstract class BannerTimeMixin {
    @Redirect(method = "render(Lnet/minecraft/world/level/block/entity/BannerBlockEntity;FLcom/mojang/blaze3d/vertex/PoseStack;"
            + "Lnet/minecraft/client/renderer/MultiBufferSource;IILnet/minecraft/world/phys/Vec3;)V",
            at = @At(value = "INVOKE", target = "Lnet/minecraft/world/level/Level;getGameTime()J"))
    private long mas$phaseZero(Level level, BannerBlockEntity banner, float partialTick, PoseStack pose,
            MultiBufferSource buffers, int light, int overlay, Vec3 camera) {
        if (!Draw.drawing()) {
            return level.getGameTime();
        }
        BlockPos pos = banner.getBlockPos();
        return -(pos.getX() * 7L + pos.getY() * 9L + pos.getZ() * 13L);
    }
}
