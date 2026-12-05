package io.github.kyoonit.mas.adapter.legacy15.mixin;

import java.util.List;
import net.minecraft.client.render.texture.TextureManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** The dynamic textures the game registered (water, lava, fire, portal, compass, clock), 1.3 and 1.4. */
@Mixin(TextureManager.class)
public interface TextureManagerAccessor {
    @Accessor("dynamicTextures")
    List<?> mas$dynamicTextures();
}
