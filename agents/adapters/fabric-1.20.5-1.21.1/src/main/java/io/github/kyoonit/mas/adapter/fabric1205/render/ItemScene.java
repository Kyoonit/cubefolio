package io.github.kyoonit.mas.adapter.fabric1205.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.entity.ItemRenderer;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.item.ItemStack;

/**
 * An inventory icon, drawn exactly as Minecraft 1.20.5 to 1.21.1 draw a slot
 * ({@code GuiGraphics.renderItem}), the canvas being the slot at {@link Placement#SLOT}: the model the
 * item renderer picks for the stack (overrides resolved with the studio world and its player, as in
 * the inventory), the GUI transform (a scale whose y is negative, which flips the normals too), the
 * GUI lighting the game picks for that model, full-bright. Only the item: no count, no durability
 * bar, no slot.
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

    BakedModel model() {
        return model;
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
        ItemRenderer renderer = Minecraft.getInstance().getItemRenderer();
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        // GuiGraphics.renderItem: one scale with y flipped (since 1.20.5, normals flipped with it).
        pose.scale(scale, -scale, scale);
        renderer.render(stack, ItemDisplayContext.GUI, false, pose, buffers, GameFacts.FULL_BRIGHT,
                OverlayTexture.NO_OVERLAY, model);
        pose.popPose();
    }
}
