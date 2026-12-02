package io.github.kyoonit.mas.adapter.fabric116.mixin;

import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * A block entity of 1.16.5 reads its block state from its level the first time it is asked, and
 * keeps it. The studio's block entities stand where the level holds nothing, so a block view gives
 * each one the state it shows (a bed's part, a chest's side, a banner's rotation).
 */
@Mixin(BlockEntity.class)
public interface BlockEntityAccessor {
    @Accessor("blockState")
    void mas$setBlockState(BlockState state);
}
