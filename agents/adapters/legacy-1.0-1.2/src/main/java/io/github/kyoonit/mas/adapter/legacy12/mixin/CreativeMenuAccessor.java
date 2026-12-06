package io.github.kyoonit.mas.adapter.legacy12.mixin;

import java.util.List;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The item list of the creative inventory's menu, as the game builds it (its blocks, every item, the
 * dyes, the spawn eggs). The menu's class is package-private, hence the target by name.
 */
@Mixin(targets = "net.minecraft.client.gui.screen.game.inventory.CreativeInventoryScreen__CreativePlayerMenu")
public interface CreativeMenuAccessor {
    @Accessor("items")
    List<?> mas$items();
}
