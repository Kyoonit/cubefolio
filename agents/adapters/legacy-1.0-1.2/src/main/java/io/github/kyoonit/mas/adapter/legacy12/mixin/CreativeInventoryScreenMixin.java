package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.gui.screen.game.inventory.CreativeInventoryScreen;
import net.minecraft.entity.mob.player.PlayerEntity;
import net.minecraft.stat.Stat;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The enumerator makes the game's creative inventory screen to read its item list (the list the
 * game builds in the screen's menu): that making is not the player opening their inventory, so it
 * counts for no achievement. Any other opening counts as in the game.
 */
@Mixin(CreativeInventoryScreen.class)
public abstract class CreativeInventoryScreenMixin {
    @Redirect(method = "<init>", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/entity/mob/player/PlayerEntity;incrementStat(Lnet/minecraft/stat/Stat;I)V"))
    private void mas$openingStat(PlayerEntity player, Stat stat, int amount) {
        if (Hooks.countCreativeOpening()) {
            player.incrementStat(stat, amount);
        }
    }
}
