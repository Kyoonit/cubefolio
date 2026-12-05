package io.github.kyoonit.mas.adapter.fabric121.render;

import java.util.Map;
import net.minecraft.client.renderer.blockentity.CopperGolemStatueBlockRenderer;
import net.minecraft.client.renderer.blockentity.ShelfRenderer;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.special.CopperGolemStatueSpecialRenderer;
import net.minecraft.client.renderer.special.PlayerHeadSpecialRenderer;

/** The small reads of the game that differ between the variants, 1.21.9 to 1.21.11. */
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

    /** The renderers the hints name that only some versions have: copper golem statue and shelf from 1.21.9. */
    static void addRendererNames(Map<Class<?>, String> names) {
        names.put(CopperGolemStatueSpecialRenderer.class, "CopperGolemStatueSpecialRenderer");
        names.put(PlayerHeadSpecialRenderer.class, "PlayerHeadSpecialRenderer");
        names.put(CopperGolemStatueBlockRenderer.class, "CopperGolemStatueBlockRenderer");
        names.put(ShelfRenderer.class, "ShelfRenderer");
    }
}
