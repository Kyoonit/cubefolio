package io.github.kyoonit.mas.adapter.legacy114.mixin;

import io.github.kyoonit.mas.adapter.legacy114.Hooks;
import net.minecraft.client.render.entity.ItemRenderer;
import net.minecraft.item.ItemStack;
import net.minecraft.util.Utils;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * The enchantment glint of a studio render: {@code off} draws no glint, {@code frozen} draws it at
 * time 0 (the glint slides with the computer's clock, {@code Utils.getTimeMillis()}). Outside a studio
 * render both calls keep the game's own value.
 */
@Mixin(ItemRenderer.class)
public abstract class ItemRendererMixin {
    @Redirect(method = "renderItem(Lnet/minecraft/item/ItemStack;Lnet/minecraft/client/render/model/block/BakedModel;)V",
            at = @At(value = "INVOKE", target = "Lnet/minecraft/item/ItemStack;hasEnchantmentGlint()Z"))
    private boolean mas$glint(ItemStack stack) {
        return Hooks.glint(stack.hasEnchantmentGlint());
    }

    @Redirect(method = "renderEnchantmentGlint", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/util/Utils;getTimeMillis()J"))
    private static long mas$glintTime() {
        return Hooks.glintTime();
    }
}
