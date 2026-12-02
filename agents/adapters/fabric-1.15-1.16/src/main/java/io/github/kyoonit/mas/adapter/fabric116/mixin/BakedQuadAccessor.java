package io.github.kyoonit.mas.adapter.fabric116.mixin;

import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** The sprite a quad of 1.16.5 is cut from (no getter in this version): tells an animated model. */
@Mixin(BakedQuad.class)
public interface BakedQuadAccessor {
    @Accessor("sprite")
    TextureAtlasSprite mas$sprite();
}
