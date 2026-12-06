package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import net.minecraft.client.renderer.item.ItemStackRenderState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Read access to the layers of a resolved item (1.21.4), to turn its glint off and describe it. */
@Mixin(ItemStackRenderState.class)
public interface ItemStackRenderStateAccessor {
    @Accessor("activeLayerCount")
    int mas$activeLayerCount();

    @Accessor("layers")
    ItemStackRenderState.LayerRenderState[] mas$layers();
}
