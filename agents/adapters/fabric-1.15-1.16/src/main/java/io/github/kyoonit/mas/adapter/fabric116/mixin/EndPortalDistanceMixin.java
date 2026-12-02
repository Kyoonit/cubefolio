package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.client.renderer.blockentity.TheEndPortalRenderer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Position;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * Minecraft 1.16.5 draws an end portal (and an end gateway, its subclass) with fewer star layers
 * the farther the camera is from the block ({@code getPasses} of the squared distance: 15 layers
 * within 16 blocks, 1 beyond 192). A block view stands at no distance from anything, and the camera
 * of the studio world is wherever the player is: while the studio draws, the distance is 0, the
 * portal as seen from nearby, the same in every session.
 */
@Mixin(TheEndPortalRenderer.class)
abstract class EndPortalDistanceMixin {
    @Redirect(method = "render", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/core/BlockPos;distSqr(Lnet/minecraft/core/Position;Z)D"))
    private double mas$nearby(BlockPos pos, Position camera, boolean centered) {
        return AgentHooks.studioDrawing() ? 0.0 : pos.distSqr(camera, centered);
    }
}
