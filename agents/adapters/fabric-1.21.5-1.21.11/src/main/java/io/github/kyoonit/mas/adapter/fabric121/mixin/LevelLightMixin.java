package io.github.kyoonit.mas.adapter.fabric121.mixin;

import io.github.kyoonit.mas.adapter.fabric121.render.Draw;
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
 * Full light for what the studio draws, whatever the level holds around it. A few renderers read the
 * level's light while they draw instead of the light they are given: the falling block's model is
 * tesselated against its level ({@code FallingBlockRenderState} in 1.21.5 to 1.21.8,
 * {@code MovingBlockRenderState} from 1.21.9: {@code ModelBlockRenderer.tesselateBlock}, the light of
 * the studio world where the entity was created, sky 15 and block 0), and a double chest combines the
 * light of its two halves (1.21.5 to 1.21.8). Every light the game reads goes through this method
 * (the two-argument overload and the model renderer's cache call it). While a studio scene is drawn
 * ({@link Draw#drawing}) the light is full ({@value #FULL_BRIGHT}, block 15 and sky 15), as for every
 * other part of a portrait or a block view; the game's own frames are not touched. Same rule as the
 * 1.15 to 1.21.4 agents (RENDERING_GUIDE.md, "Level light"). A painting reads its light earlier, when
 * its render state is made: {@code Draw.EntityView} sets it there.
 */
@Mixin(LevelRenderer.class)
abstract class LevelLightMixin {
    @Unique
    private static final int FULL_BRIGHT = 15728880;

    @Inject(method = "getLightColor(Lnet/minecraft/client/renderer/LevelRenderer$BrightnessGetter;"
            + "Lnet/minecraft/world/level/BlockAndTintGetter;Lnet/minecraft/world/level/block/state/BlockState;"
            + "Lnet/minecraft/core/BlockPos;)I", at = @At("HEAD"), cancellable = true)
    private static void mas$fullLight(LevelRenderer.BrightnessGetter brightness, BlockAndTintGetter level,
            BlockState state, BlockPos pos, CallbackInfoReturnable<Integer> result) {
        if (Draw.drawing()) {
            result.setReturnValue(FULL_BRIGHT);
        }
    }
}
