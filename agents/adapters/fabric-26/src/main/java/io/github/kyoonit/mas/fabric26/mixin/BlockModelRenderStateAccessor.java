package io.github.kyoonit.mas.fabric26.mixin;

import it.unimi.dsi.fastutil.ints.IntList;
import net.minecraft.client.renderer.block.BlockModelRenderState;
import net.minecraft.client.renderer.special.SpecialModelRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Read access to a resolved block model: special renderer (block entity models) and tints. */
@Mixin(BlockModelRenderState.class)
public interface BlockModelRenderStateAccessor {
    @Accessor("specialRenderer")
    SpecialModelRenderer<?> mas$specialRenderer();

    @Accessor("tintLayers")
    IntList mas$tintLayers();
}
