package io.github.kyoonit.mas.adapter.fabric119.mixin;

import net.minecraft.world.item.CreativeModeTab;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The name a creative tab of 1.17 to 1.19.2 is created with ({@code buildingBlocks},
 * {@code decorations}…, the end of its title's translation key {@code itemGroup.<name>}): the tab's
 * identifier in an index, as the 1.16.5 and 1.12 agents give it (tabs have no registry identifier
 * before 1.19.3). {@code getRecipeFolderName} gives another name for some tabs.
 */
@Mixin(CreativeModeTab.class)
public interface CreativeModeTabAccessor {
    @Accessor("langId")
    String mas$langId();
}
