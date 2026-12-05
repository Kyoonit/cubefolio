package io.github.kyoonit.mas.adapter.legacy12.mixin;

import java.util.List;
import net.minecraft.client.render.texture.TextureManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** The dynamic textures the texture manager ticks and uploads (registration order). */
@Mixin(TextureManager.class)
public interface TextureManagerAccessor {
    @Accessor("dynamicTextures")
    List<?> mas$dynamicTextures();
}
