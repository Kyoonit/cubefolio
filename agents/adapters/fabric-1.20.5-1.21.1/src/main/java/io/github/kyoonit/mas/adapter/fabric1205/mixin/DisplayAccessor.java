package io.github.kyoonit.mas.adapter.fabric1205.mixin;

import net.minecraft.world.entity.Display;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * A display entity (block, item, text) draws from a render state that its client tick builds when its
 * data has changed ({@code onSyncedDataUpdated} sets this flag); a portrait entity is never sent its
 * data, so the portrait sets the flag before running that tick once.
 */
@Mixin(Display.class)
public interface DisplayAccessor {
    @Accessor("updateRenderState")
    void mas$setUpdateRenderState(boolean value);
}
