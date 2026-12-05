package io.github.kyoonit.mas.adapter.fabric120.mixin;

import net.minecraft.world.entity.Display;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * From 1.20 a display entity is drawn from a render state its client tick builds once its data has
 * arrived ({@code updateRenderState}, set by {@code onSyncedDataUpdated}): the portrait sets the flag
 * as that arrival does ({@code GameCalls.buildRenderState}). In the variants of 1.20 and later only,
 * added to the mixin list by build.gradle.kts.
 */
@Mixin(Display.class)
public interface DisplayAccessor {
    @Accessor("updateRenderState")
    void mas$setUpdateRenderState(boolean value);
}
