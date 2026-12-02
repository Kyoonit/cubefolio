package io.github.kyoonit.mas.adapter.legacy112.mixin;

import net.minecraft.client.render.TextRenderer;
import net.minecraft.client.render.block.entity.BlockEntityRenderDispatcher;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The text renderer of the block entity renderers. The game sets it only while a world is drawn;
 * the sign renderer needs it to lay out its (empty) lines in a studio render drawn without a world.
 */
@Mixin(BlockEntityRenderDispatcher.class)
public interface BlockEntityRenderDispatcherAccessor {
    @Accessor("textRenderer")
    TextRenderer mas$textRenderer();

    @Accessor("textRenderer")
    void mas$setTextRenderer(TextRenderer textRenderer);
}
