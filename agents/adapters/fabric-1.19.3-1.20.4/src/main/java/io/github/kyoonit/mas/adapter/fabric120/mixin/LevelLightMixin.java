package io.github.kyoonit.mas.adapter.fabric120.mixin;

import io.github.kyoonit.mas.adapter.fabric120.AgentHooks;
import net.minecraft.client.renderer.LevelRenderer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.BlockAndTintGetter;
import net.minecraft.world.level.block.state.BlockState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * Full light for what the studio draws, whatever the level holds around it. Two entity renderers of
 * Minecraft 1.19.3 to 1.20.4 ignore the light they are given and read it from the level at the
 * entity's blocks: {@code PaintingRenderer} (one value per block of the canvas,
 * {@code LevelRenderer.getLightColor(level, pos)}) and {@code FallingBlockRenderer} (the block model
 * tesselated against the level, {@code ModelBlockRenderer.tesselateBlock}). The studio entity stands
 * at the origin of the void world, under the start platform the version generates, so that light was
 * the studio world's: a falling block came out about 6 % darker than every other portrait and than
 * the 1.19.2 and 1.20.6 agents' (mean RGB 157.4, 148.9, 117.1 against 166.8, 158.1, 124.4). While a
 * studio pass is drawn the level light is full ({@value #FULL_BRIGHT}, block 15 and sky 15), the light
 * every other part of a portrait or a block view receives ({@code GameFacts.FULL_BRIGHT}); the game's
 * own frames are not touched. Same rule as the 1.16.5, 1.17-1.19.2, 1.20.5-1.21.1 and 1.21.2-1.21.4
 * agents (D-115). Block views draw with the single-block path, which reads no level light.
 */
@Mixin(LevelRenderer.class)
abstract class LevelLightMixin {
    /** {@code LightTexture.pack(15, 15)}: full block and sky light. */
    @Unique
    private static final int FULL_BRIGHT = 15728880;

    @Inject(method = "getLightColor(Lnet/minecraft/world/level/BlockAndTintGetter;"
            + "Lnet/minecraft/world/level/block/state/BlockState;Lnet/minecraft/core/BlockPos;)I",
            at = @At("HEAD"), cancellable = true)
    private static void mas$fullLight(BlockAndTintGetter level, BlockState state, BlockPos pos,
            CallbackInfoReturnable<Integer> result) {
        if (AgentHooks.studioDrawing()) {
            result.setReturnValue(FULL_BRIGHT);
        }
    }
}
