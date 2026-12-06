package io.github.kyoonit.mas.adapter.fabric121.render;

import io.github.kyoonit.mas.adapter.fabric121.mixin.ItemLayerAccessor;
import io.github.kyoonit.mas.adapter.fabric121.mixin.ItemStackRenderStateAccessor;
import java.util.Map;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.resources.metadata.animation.AnimationMetadataSection;

/** The small reads of the game that differ between the variants, 1.21.5. */
final class GameCalls {
    private GameCalls() {
    }

    /**
     * Whether the resolved item shows an animated texture. 1.21.5 has no such flag; it is computed as
     * 1.21.6 sets it ({@code BlockModelWrapper} and {@code SpecialModelWrapper}): a layer with a glint,
     * or a quad whose sprite has animation metadata ({@code TextureAtlasSprite#isAnimated} of 1.21.6).
     */
    static boolean animated(ItemStackRenderState state) {
        ItemStackRenderStateAccessor access = (ItemStackRenderStateAccessor) state;
        ItemStackRenderState.LayerRenderState[] layers = access.mas$layers();
        for (int i = 0; i < access.mas$activeLayerCount(); i++) {
            if (((ItemLayerAccessor) layers[i]).mas$foilType() != ItemStackRenderState.FoilType.NONE) {
                return true;
            }
            for (BakedQuad quad : layers[i].prepareQuadList()) {
                if (quad.sprite().contents().metadata().getSection(AnimationMetadataSection.TYPE).isPresent()) {
                    return true;
                }
            }
        }
        return false;
    }

    /** Null: 1.21.5 has no such flag (it came with the GUI item atlas of 1.21.6). */
    static Boolean oversized(ItemStackRenderState state) {
        return null;
    }

    /** None in 1.21.5: the copper golem statue, the shelf and the player head's renderers came later. */
    static void addRendererNames(Map<Class<?>, String> names) {
    }

    /** No leash drawn: 1.21.5 keeps a single leash. */
    static void dropLeash(EntityRenderState state) {
        state.leashState = null;
    }
}
