package io.github.kyoonit.mas.adapter.fabric121.mixin;

import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.special.SpecialModelRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Read access to one layer of a resolved item: special renderer, tints and glint. */
@Mixin(ItemStackRenderState.LayerRenderState.class)
public interface ItemLayerAccessor {
    @Accessor("specialRenderer")
    SpecialModelRenderer<Object> mas$specialRenderer();

    /** An array in 1.21.5 to 1.21.11 (an {@code IntList} in 26.x). */
    @Accessor("tintLayers")
    int[] mas$tintLayers();

    @Accessor("foilType")
    ItemStackRenderState.FoilType mas$foilType();
}
