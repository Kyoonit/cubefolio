package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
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
 * Full light for what the studio draws, whatever the level holds around it. Some renderers of
 * 1.21.2 to 1.21.4 read the level's light at draw time instead of the light they are given: the
 * falling block's model is tesselated against its level ({@code FallingBlockRenderState.level},
 * {@code ModelBlockRenderer.tesselateBlock}: the light of the studio world where the entity was
 * created), a double chest combines the light of its two halves. While a studio pass is drawn
 * that light is full ({@value #FULL_BRIGHT}, block 15 and sky 15), as for every other part of a
 * portrait or a block view; the game's own frames are not touched. Same rule as the 1.16.5 agent
 * (RENDERING_GUIDE.md, "Level light"). A painting reads its light earlier, when its render state is
 * made: EntityScene sets it there.
 */
@Mixin(LevelRenderer.class)
abstract class LevelLightMixin {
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
