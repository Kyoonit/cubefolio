package io.github.kyoonit.mas.adapter.fabric1205.render;

import org.joml.Quaternionf;

/**
 * The camera orientation the inventory screen of Minecraft 1.21 and 1.21.1 gives the billboards
 * (fireballs, thrown items, orbs) while it draws an entity: the inverse of its own tilt followed by
 * half a turn about y ({@code InventoryScreen.renderEntityInInventory},
 * {@code overrideCameraOrientation}). Since 1.21 the camera's rotation holds that half turn
 * ({@code Camera.setRotation}: {@code π - yaw}) and the billboards no longer add it
 * ({@code ThrownItemRenderer} lost its {@code YP 180}).
 */
final class InventoryCamera {
    private InventoryCamera() {
    }

    /** The orientation for a view turned by {@code turn}; {@code turn} is left unchanged. */
    static Quaternionf orientation(Quaternionf turn) {
        return turn.conjugate(new Quaternionf()).rotateY((float) Math.PI);
    }
}
