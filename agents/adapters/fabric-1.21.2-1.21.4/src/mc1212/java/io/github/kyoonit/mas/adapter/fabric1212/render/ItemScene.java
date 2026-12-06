package io.github.kyoonit.mas.adapter.fabric1212.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.entity.ItemRenderer;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.tags.ItemTags;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.item.ItemStack;

/**
 * An inventory icon of Minecraft 1.21.2 or 1.21.3 (source variant {@code mc1212}), drawn exactly as
 * {@code GuiGraphics.renderItem} of these versions draws a slot, the canvas being the slot at
 * {@link Placement#SLOT}: the baked model the item renderer picks for the stack (overrides resolved
 * with the studio world and its player, as in the inventory), y flipped by a negative scale, then
 * {@code ItemRenderer.render} (or {@code renderBundleItem} for a bundle), lit by the GUI lighting the
 * game picks for that model, full-bright. Only the item: no count, no durability bar, no slot.
 */
final class ItemScene implements RenderBackend.Prepared, GlCanvas.Scene {
    private final ItemStack stack;
    private final BakedModel model;
    private final boolean glintFrozen;

    ItemScene(ItemStack stack, String glint) {
        Minecraft mc = Minecraft.getInstance();
        this.stack = stack;
        this.model = mc.getItemRenderer().getModel(stack, mc.level, mc.player, 0);
        // glint "off" (the default) or "frozen": the glint the game would draw, at instant 0.
        this.glintFrozen = "frozen".equals(glint);
    }

    @Override
    public Placement initialPlacement() {
        return Placement.SLOT;
    }

    @Override
    public void light() {
        if (model.usesBlockLight()) {
            Lighting.setupFor3DItems();
        } else {
            Lighting.setupForFlatItems();
        }
    }

    @Override
    public boolean glintFrozen() {
        return glintFrozen;
    }

    @Override
    public boolean glintOff() {
        return !glintFrozen;
    }

    @Override
    public void draw(PoseStack pose, MultiBufferSource.BufferSource buffers, int canvas, Placement placement) {
        Minecraft mc = Minecraft.getInstance();
        ItemRenderer renderer = mc.getItemRenderer();
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        // GuiGraphics.renderItem: pose.scale(16, -16, 16), 16 being the slot.
        pose.scale(scale, -scale, scale);
        if (stack.is(ItemTags.BUNDLES)) {
            renderer.renderBundleItem(stack, ItemDisplayContext.GUI, false, pose, buffers, GameFacts.FULL_BRIGHT,
                    OverlayTexture.NO_OVERLAY, model, mc.level, mc.player, 0);
        } else {
            renderer.render(stack, ItemDisplayContext.GUI, false, pose, buffers, GameFacts.FULL_BRIGHT,
                    OverlayTexture.NO_OVERLAY, model);
        }
        pose.popPose();
    }
}
