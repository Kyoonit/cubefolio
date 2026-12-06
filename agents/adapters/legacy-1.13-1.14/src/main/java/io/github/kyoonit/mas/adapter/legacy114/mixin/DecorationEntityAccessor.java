package io.github.kyoonit.mas.adapter.legacy114.mixin;

import net.minecraft.entity.decoration.DecorationEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Invoker;

/**
 * The game's placement of a hanging decoration ({@code updateShape}): its position and its box from
 * its attachment block, its facing and its size (a painting's motive). Up to 1.14.2 loading a
 * decoration places it again ({@code setDirection}); from 1.14.3 loading only sets the facing field, so
 * a painting keeps the box of the motive it had before its variant data. The studio asks for the
 * placement once the data is loaded, so that the box the portrait is framed by is the painting's own
 * in every version (D-115: a fixed state, independent of how a version loads).
 */
@Mixin(DecorationEntity.class)
public interface DecorationEntityAccessor {
    @Invoker("updateShape")
    void mas$updateShape();
}
