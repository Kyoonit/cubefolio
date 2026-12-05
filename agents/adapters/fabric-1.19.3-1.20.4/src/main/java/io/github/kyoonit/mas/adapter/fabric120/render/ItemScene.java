package io.github.kyoonit.mas.adapter.fabric120.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.adapter.fabric120.GameCalls;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.world.item.ItemStack;
import org.joml.Matrix4f;

/**
 * An inventory icon, drawn exactly as Minecraft draws a slot ({@code GuiGraphics.renderItem} in
 * 1.20, {@code ItemRenderer.renderGuiItem} before), the canvas being the slot at
 * {@link Placement#SLOT}: the model the item renderer picks for the stack (overrides resolved with
 * the studio world and its player, as in the inventory), the GUI transform (y flipped by a matrix,
 * then a uniform scale; 1.19.3 flips y on the model-view matrix, which also leaves the normals
 * untouched), the GUI lighting the game picks for that model, full-bright, in the GUI display
 * context. Only the item: no count, no durability bar, no slot.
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
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        // GuiGraphics.renderItem: the y flip by a matrix (normals untouched), then a uniform scale.
        pose.mulPoseMatrix(new Matrix4f().scaling(1.0F, -1.0F, 1.0F));
        pose.scale(scale, scale, scale);
        GameCalls.renderGuiItem(Minecraft.getInstance().getItemRenderer(), stack, pose, buffers, GameFacts.FULL_BRIGHT,
                OverlayTexture.NO_OVERLAY, model);
        pose.popPose();
    }
}
