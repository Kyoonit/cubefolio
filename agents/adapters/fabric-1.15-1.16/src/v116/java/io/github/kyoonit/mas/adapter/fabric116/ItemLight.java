package io.github.kyoonit.mas.adapter.fabric116;

import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.world.item.ItemStack;

/**
 * The light of an inventory icon in Minecraft 1.16 (source folder {@code v116}, D-57; 1.15.2 has the
 * same class in {@code src/mc1152}): the model's {@code gui_light}, as
 * {@code ItemRenderer.renderGuiItem} reads it.
 */
public final class ItemLight {
    private ItemLight() {
    }

    /** Whether the game lights the icon of {@code stack}, drawn with {@code model}, as a block. */
    public static boolean usesBlockLight(BakedModel model, ItemStack stack) {
        return model.usesBlockLight();
    }
}
