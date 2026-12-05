package io.github.kyoonit.mas.adapter.fabric119.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.math.Matrix4f;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.block.model.ItemTransforms;
import net.minecraft.client.renderer.entity.ItemRenderer;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.world.item.ItemStack;

/**
 * An inventory icon, drawn exactly as Minecraft 1.17 to 1.19.2 draws a slot
 * ({@code ItemRenderer.renderAndDecorateItem} then {@code renderGuiItem}), the canvas being the slot
 * at {@link Placement#SLOT}: the model the item renderer picks for the stack (overrides resolved
 * with no level and the studio's player, as the inventory screen does), the GUI transform (y
 * flipped, then a uniform scale, both in the model view of the game, so normals are untouched), the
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
        // ItemRenderer.tryRenderGuiItem: getModel(stack, null, player, seed 0).
        this.model = mc.getItemRenderer().getModel(stack, null, mc.player, 0);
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
        // renderGuiItem: the y flip and the scale sit in the model view (normals untouched): here, in
        // the pose matrix only.
        pose.mulPoseMatrix(Matrix4f.createScaleMatrix(scale, -scale, scale));
        renderer.render(stack, ItemTransforms.TransformType.GUI, false, pose, buffers, GameFacts.FULL_BRIGHT,
                OverlayTexture.NO_OVERLAY, model);
        pose.popPose();
    }
}
