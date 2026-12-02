package io.github.kyoonit.mas.adapter.fabric116.mixin;

import net.minecraft.world.item.CreativeModeTab;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The name a creative tab of 1.16.5 is created with ({@code buildingBlocks}, {@code decorations}…,
 * the end of its title's translation key {@code itemGroup.<name>}): the tab's identifier in an
 * index, as the 1.12 agent gives it. {@code getRecipeFolderName} gives another name for some tabs.
 */
@Mixin(CreativeModeTab.class)
public interface CreativeModeTabAccessor {
    @Accessor("langId")
    String mas$langId();
}
