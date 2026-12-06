package io.github.kyoonit.mas.adapter.legacy114.mixin;

import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.state.BlockState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The block state a block entity caches: without it, {@code getBlockState()} reads the world at the
 * block entity's position. A block view's block entity is placed nowhere in the world, so its state
 * is the view's own.
 */
@Mixin(BlockEntity.class)
public interface BlockEntityAccessor {
    @Accessor("blockState")
    void mas$setBlockState(BlockState state);
}
