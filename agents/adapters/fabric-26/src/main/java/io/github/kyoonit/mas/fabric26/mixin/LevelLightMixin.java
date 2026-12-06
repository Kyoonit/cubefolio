package io.github.kyoonit.mas.fabric26.mixin;

import io.github.kyoonit.mas.fabric26.AgentHooks;
import net.minecraft.core.BlockPos;
import net.minecraft.util.LightCoordsUtil;
import net.minecraft.world.level.BlockAndLightGetter;
import net.minecraft.world.level.block.state.BlockState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Full light for what the studio draws, whatever the level holds around it (D-115). Two entity
 * renderers of 26.x ignore the light they are given and read it from the level: {@code
 * PaintingRenderer} fills {@code lightCoordsPerBlock} when its state is extracted (one value per block
 * of the canvas), and {@code FallingBlockRenderer} hands the level's light engine to its
 * {@code MovingBlockRenderState}, whose model is lit by {@code BlockModelLighter} when the node is
 * drawn. Both end in this method (the two-argument overload and the lighter's cache call it): the
 * studio world's sky and block light at the entity's place, which depend on the world the version
 * generates, its light engine and the time of day. While the studio extracts or draws a scene
 * ({@link AgentHooks#studioDrawing()}, render thread only) the light is full
 * ({@link LightCoordsUtil#FULL_BRIGHT}, block 15 and sky 15), the light every other part of a
 * portrait or a block view receives; the game's own frames and section compilers are not touched.
 * Same rule as the 1.15 to 1.21.11 agents (RENDERING_GUIDE.md, "Level light"); the method is the
 * same in every 26.x version built here.
 */
@Mixin(LightCoordsUtil.class)
abstract class LevelLightMixin {
    @Inject(method = "getLightCoords(Lnet/minecraft/util/LightCoordsUtil$BrightnessGetter;"
            + "Lnet/minecraft/world/level/BlockAndLightGetter;Lnet/minecraft/world/level/block/state/BlockState;"
            + "Lnet/minecraft/core/BlockPos;)I", at = @At("HEAD"), cancellable = true)
    private static void mas$fullLight(LightCoordsUtil.BrightnessGetter brightness, BlockAndLightGetter level,
            BlockState state, BlockPos pos, CallbackInfoReturnable<Integer> result) {
        if (AgentHooks.studioDrawing()) {
            result.setReturnValue(LightCoordsUtil.FULL_BRIGHT);
        }
    }
}
