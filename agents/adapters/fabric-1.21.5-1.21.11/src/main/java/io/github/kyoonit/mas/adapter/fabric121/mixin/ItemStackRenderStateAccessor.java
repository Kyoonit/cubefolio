package io.github.kyoonit.mas.adapter.fabric121.mixin;

import net.minecraft.client.renderer.item.ItemStackRenderState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Read access to the layers of a resolved item, to turn its glint off and describe it. */
@Mixin(ItemStackRenderState.class)
public interface ItemStackRenderStateAccessor {
    @Accessor("activeLayerCount")
    int mas$activeLayerCount();

    @Accessor("layers")
    ItemStackRenderState.LayerRenderState[] mas$layers();
}
