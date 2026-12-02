package io.github.kyoonit.mas.fabric26.mixin;

import it.unimi.dsi.fastutil.ints.IntList;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.special.SpecialModelRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Read access to one layer of a resolved item: special renderer, tints and glint. */
@Mixin(ItemStackRenderState.LayerRenderState.class)
public interface ItemLayerAccessor {
    @Accessor("specialRenderer")
    SpecialModelRenderer<Object> mas$specialRenderer();

    @Accessor("tintLayers")
    IntList mas$tintLayers();

    @Accessor("foilType")
    ItemStackRenderState.FoilType mas$foilType();
}
