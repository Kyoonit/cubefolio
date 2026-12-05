package io.github.kyoonit.mas.adapter.fabric1212.render;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.item.ItemStack;

/**
 * An inventory icon of Minecraft 1.21.4 (source variant {@code mc1214}): the stack resolved once by
 * the game's item model resolver in the GUI context (item model definitions, new in 1.21.4), then
 * drawn exactly as {@code GuiGraphics.renderItem} draws a slot (the canvas being the slot at
 * {@link Placement#SLOT}: y flipped by a negative scale, then {@code ItemStackRenderState.render}),
 * lit by the GUI lighting the game picks for that item, full-bright. Only the item: no count, no
 * durability bar, no slot.
 */
final class ItemScene implements RenderBackend.Prepared, GlCanvas.Scene {
    private final ItemStackRenderState state = new ItemStackRenderState();
    private final boolean glintFrozen;

    ItemScene(ItemStack stack, String glint) {
        Minecraft mc = Minecraft.getInstance();
        mc.getItemModelResolver().updateForTopItem(state, stack, ItemDisplayContext.GUI, false, mc.level, mc.player, 0);
        // glint "off" (the default) or "frozen": the glint the game would draw, at instant 0.
        this.glintFrozen = "frozen".equals(glint);
        if (!glintFrozen) {
            // glint "off": the layers are drawn without the enchantment glint.
            ItemFacts.removeGlint(state);
        }
    }

    @Override
    public Placement initialPlacement() {
        return Placement.SLOT;
    }

    @Override
    public void light() {
        if (state.usesBlockLight()) {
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
        // GuiGraphics.renderItem: pose.scale(16, -16, 16), 16 being the slot.
        pose.scale(scale, -scale, scale);
        state.render(pose, buffers, GameFacts.FULL_BRIGHT, OverlayTexture.NO_OVERLAY);
        pose.popPose();
    }
}
