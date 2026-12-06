package io.github.kyoonit.mas.adapter.fabric116;

import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;

/**
 * The light of an inventory icon in Minecraft 1.15 and 1.15.1 (source variant {@code mc1150}, D-57):
 * models have no {@code gui_light} yet; {@code ItemRenderer.renderGuiItem} lights flat every model
 * that is not 3D in the GUI, and the shield and the trident (wave U5, read in the 1.15.1 bytecode).
 */
public final class ItemLight {
    private ItemLight() {
    }

    /** Whether the game lights the icon of {@code stack}, drawn with {@code model}, as a block. */
    public static boolean usesBlockLight(BakedModel model, ItemStack stack) {
        Item item = stack.getItem();
        return model.isGui3d() && item != Items.SHIELD && item != Items.TRIDENT;
    }
}
