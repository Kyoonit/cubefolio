package io.github.kyoonit.mas.adapter.fabric1205.render;

import org.joml.Quaternionf;

/**
 * The camera orientation the inventory screen of Minecraft 1.20.5 and 1.20.6 gives the billboards
 * (fireballs, thrown items, orbs) while it draws an entity: the inverse of its own tilt
 * ({@code InventoryScreen.renderEntityInInventory}, {@code overrideCameraOrientation}). The camera's
 * rotation of these versions holds no half turn; the billboards add it themselves
 * ({@code ThrownItemRenderer}: {@code YP 180}).
 */
final class InventoryCamera {
    private InventoryCamera() {
    }

    /** The orientation for a view turned by {@code turn}; {@code turn} is left unchanged. */
    static Quaternionf orientation(Quaternionf turn) {
        return turn.conjugate(new Quaternionf());
    }
}
