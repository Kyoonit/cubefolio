package io.github.kyoonit.mas.adapter.legacy112.mixin;

import net.minecraft.client.render.entity.ItemRenderer;
import net.minecraft.client.world.color.ItemColors;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The item colours the item renderer applies to tinted quads (1.12.2 keeps them in the renderer and
 * has no getter): a quad with a tint index is tinted only when the item has a colour provider.
 */
@Mixin(ItemRenderer.class)
public interface ItemRendererAccessor {
    @Accessor("colors")
    ItemColors mas$colors();
}
