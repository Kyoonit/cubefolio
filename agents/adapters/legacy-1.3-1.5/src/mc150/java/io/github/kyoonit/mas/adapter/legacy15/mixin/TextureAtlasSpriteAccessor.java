package io.github.kyoonit.mas.adapter.legacy15.mixin;

import java.util.List;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The frames of a sprite, as the game loaded them from its image (one {@code Texture} each, pixels
 * kept on the CPU): the enumerator reads the alpha of frame 0, the frame a studio session shows, to
 * tell an opaque sprite that fills its slot (lava, the signs' planks) from a lost transparency.
 */
@Mixin(TextureAtlasSprite.class)
public interface TextureAtlasSpriteAccessor {
    @Accessor("frames")
    List<?> mas$frames();
}
