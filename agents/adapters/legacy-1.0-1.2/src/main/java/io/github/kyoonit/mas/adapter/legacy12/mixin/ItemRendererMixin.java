package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.render.entity.ItemRenderer;
import net.minecraft.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The enchantment glint of a studio render: {@code off} draws no glint, {@code frozen} draws it at
 * time 0 (before 1.3 the glint scrolls with the wall clock, {@code System.currentTimeMillis()}).
 * Outside a studio render both calls keep the game's own value. The slot's glint is drawn by
 * {@code renderGuiItemWithEnchantmentGlint}, over the item.
 */
@Mixin(ItemRenderer.class)
public abstract class ItemRendererMixin {
    @Redirect(method = "renderGuiItemWithEnchantmentGlint", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/item/ItemStack;hasEnchantmentGlint()Z"))
    private boolean mas$glint(ItemStack stack) {
        return Hooks.glint(stack.hasEnchantmentGlint());
    }

    @Redirect(method = "renderEnchantmentGlint", at = @At(value = "INVOKE",
            target = "Ljava/lang/System;currentTimeMillis()J"))
    private long mas$glintTime() {
        return Hooks.glintTime();
    }
}
