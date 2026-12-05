package io.github.kyoonit.mas.adapter.fabric121.render;

import java.util.Map;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.special.PlayerHeadSpecialRenderer;

/** The small reads of the game that differ between the variants, 1.21.6 to 1.21.8. */
final class GameCalls {
    private GameCalls() {
    }

    /** Whether the resolved item shows an animated texture (the game's own flag, from 1.21.6). */
    static boolean animated(ItemStackRenderState state) {
        return state.isAnimated();
    }

    /** Whether the game draws the item larger than its slot (the game's own flag, from 1.21.6), or null. */
    static Boolean oversized(ItemStackRenderState state) {
        return state.isOversizedInGui();
    }

    /** The renderers the hints name that only some versions have: the player head's from 1.21.6. */
    static void addRendererNames(Map<Class<?>, String> names) {
        names.put(PlayerHeadSpecialRenderer.class, "PlayerHeadSpecialRenderer");
    }

    /** No leash drawn: 1.21.6 and later keep a list of leashes. */
    static void dropLeash(EntityRenderState state) {
        state.leashStates = null;
    }
}
