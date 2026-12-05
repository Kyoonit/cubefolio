package io.github.kyoonit.mas.adapter.legacy15;

import net.minecraft.client.render.entity.EntityRenderDispatcher;

/**
 * The entity hitboxes (F3+B, {@code EntityRenderDispatcher.renderHitboxes}, 1.4.4): off during an
 * entity pass, then put back as the player left them. Before 1.4.4 there are none (src/nohitbox).
 */
final class Hitboxes {
    private Hitboxes() {
    }

    static boolean shown() {
        return EntityRenderDispatcher.renderHitboxes;
    }

    static void show(boolean shown) {
        EntityRenderDispatcher.renderHitboxes = shown;
    }
}
