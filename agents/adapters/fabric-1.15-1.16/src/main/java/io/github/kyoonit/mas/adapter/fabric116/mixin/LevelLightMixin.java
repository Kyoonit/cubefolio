package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.BlockAndTintGetter;
import net.minecraft.world.level.block.state.BlockState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Two entity renderers of Minecraft 1.16.5 ignore the light they are given and read it from the
 * level at the entity's blocks: {@code PaintingRenderer} (one value per block of the canvas) and
 * {@code FallingBlockRenderer} (the block model tessellated against the level). The studio entity
 * stands at the origin, under the start platform of the void world, where the sky light is 0: a
 * painting came out nearly black. While the studio draws, the level light is the full light every
 * other renderer of the portrait receives ({@code GameFacts.FULL_BRIGHT}), as the level renderer
 * itself gives emissive blocks. The studio draws block views with {@code renderSingleBlock}, which
 * reads no level light, so they are unchanged.
 */
@Mixin(LevelRenderer.class)
abstract class LevelLightMixin {
    /** {@code LightTexture.pack(15, 15)}: full block and sky light. */
    private static final int FULL_BRIGHT = 15728880;

    @Inject(method = "getLightColor(Lnet/minecraft/world/level/BlockAndTintGetter;"
            + "Lnet/minecraft/world/level/block/state/BlockState;Lnet/minecraft/core/BlockPos;)I",
            at = @At("HEAD"), cancellable = true)
    private static void mas$fullLight(BlockAndTintGetter level, BlockState state, BlockPos pos,
            CallbackInfoReturnable<Integer> light) {
        if (AgentHooks.studioDrawing()) {
            light.setReturnValue(FULL_BRIGHT);
        }
    }
}
