package io.github.kyoonit.mas.adapter.fabric121.render;

import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.item.ItemStack;

/**
 * An inventory icon: the stack resolved once by the game's item model resolver in the GUI context,
 * then drawn exactly as the game's GUI item atlas draws a slot (the canvas being the slot at
 * {@link Placement#SLOT}), lit by the GUI lighting the game picks for that item. Only the item: no
 * count, no durability bar, no slot.
 */
final class ItemScene implements RenderBackend.Prepared, GpuCanvas.Scene {
    private final ItemStackRenderState state = new ItemStackRenderState();
    private final StudioLight lighting;
    private final boolean glintFrozen;

    ItemScene(ItemStack stack, String glint) {
        Minecraft mc = Minecraft.getInstance();
        mc.getItemModelResolver().updateForTopItem(state, stack, ItemDisplayContext.GUI, mc.level, mc.player, 0);
        this.glintFrozen = "frozen".equals(glint);
        if (!glintFrozen) {
            // glint "off" (the default): the layers are drawn without the enchantment glint.
            GameFacts.removeGlint(state);
        }
        this.lighting = state.usesBlockLight() ? StudioLight.ITEMS_3D : StudioLight.ITEMS_FLAT;
    }

    @Override
    public Placement initialPlacement() {
        return Placement.SLOT;
    }

    @Override
    public StudioLight lighting() {
        return lighting;
    }

    @Override
    public boolean glintFrozen() {
        return glintFrozen;
    }

    @Override
    public void draw(PoseStack pose, int canvas, Placement placement) {
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        pose.scale(scale, -scale, scale);
        Draw.item(state, pose);
        pose.popPose();
    }
}
