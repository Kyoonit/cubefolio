package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.special.SpecialModelRenderer;
import net.minecraft.client.resources.model.BakedModel;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Read access to one layer of a resolved item (1.21.4): model, special renderer, tints and glint. */
@Mixin(ItemStackRenderState.LayerRenderState.class)
public interface ItemLayerAccessor {
    @Accessor("model")
    BakedModel mas$model();

    @Accessor("specialRenderer")
    SpecialModelRenderer<Object> mas$specialRenderer();

    @Accessor("tintLayers")
    int[] mas$tintLayers();

    @Accessor("foilType")
    ItemStackRenderState.FoilType mas$foilType();
}
