package io.github.kyoonit.mas.adapter.fabric116.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import net.minecraft.client.Minecraft;
import io.github.kyoonit.mas.adapter.fabric116.ItemLight;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.block.model.ItemTransforms;
import net.minecraft.client.renderer.entity.ItemRenderer;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.world.item.ItemStack;

/**
 * An inventory icon, drawn exactly as Minecraft 1.16.5 draws a slot ({@code ItemRenderer.renderGuiItem}),
 * the canvas being the slot at {@link Placement#SLOT}: the model the item renderer picks for the
 * stack (overrides resolved without a level or an entity, as the game's {@code renderAndDecorateFakeItem}
 * does: a compass or a clock then shows its resting image instead of a needle that wobbles from one
 * frame to the next), the GUI transform (in the fixed-function model view: translation, y flipped,
 * uniform scale), the GUI lighting the game picks for that model, full-bright. Only the item: no
 * count, no durability bar, no slot.
 */
// 1.16.5 marks its fixed-function calls (matrix stack, alpha test, rescaled normals) deprecated;
// they are what the game itself draws with in this version.
@SuppressWarnings("deprecation")
final class ItemScene implements RenderBackend.Prepared, GlCanvas.Scene {
    private final ItemStack stack;
    private final BakedModel model;
    private final boolean glintOff;

    ItemScene(ItemStack stack, String glint) {
        Minecraft mc = Minecraft.getInstance();
        this.stack = stack;
        this.model = mc.getItemRenderer().getModel(stack, null, null);
        // glint "off" (the default) or "frozen": the glint the game would draw, at instant 0.
        this.glintOff = !"frozen".equals(glint);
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
        if (ItemLight.usesBlockLight(model, stack)) {
            Lighting.setupFor3DItems();
        } else {
            Lighting.setupForFlatItems();
        }
    }

    @Override
    public boolean glintOff() {
        return glintOff;
    }

    @Override
    public void draw(PoseStack pose, MultiBufferSource.BufferSource buffers, int canvas, Placement placement) {
        ItemRenderer renderer = Minecraft.getInstance().getItemRenderer();
        float scale = placement.unit * canvas;
        // renderGuiItem: the slot transform goes to the fixed-function model view, which the canvas
        // keeps until its buffers are drawn (normals flipped and rescaled by OpenGL, as in the game).
        RenderSystem.translatef(canvas / 2.0F + placement.offsetX * canvas,
                canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        RenderSystem.scalef(1.0F, -1.0F, 1.0F);
        RenderSystem.scalef(scale, scale, scale);
        renderer.render(stack, ItemTransforms.TransformType.GUI, false, pose, buffers, GameFacts.FULL_BRIGHT,
                OverlayTexture.NO_OVERLAY, model);
    }
}
