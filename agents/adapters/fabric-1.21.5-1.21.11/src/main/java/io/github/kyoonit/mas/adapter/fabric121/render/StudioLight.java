package io.github.kyoonit.mas.adapter.fabric121.render;

/**
 * The game's GUI lightings a scene is drawn with. 1.21.6 and later name them {@code Lighting.Entry};
 * 1.21.5 sets them with static calls ({@code Lighting.setupForFlatItems} and the like): each
 * variant's {@code GpuCalls} turns this into the game's own call.
 */
enum StudioLight {
    /** Flat items of the inventory (sprites): {@code ITEMS_FLAT}. */
    ITEMS_FLAT,
    /** Block items and 3D models of the inventory: {@code ITEMS_3D}. */
    ITEMS_3D,
    /** An entity of the inventory screen: {@code ENTITY_IN_UI}. */
    ENTITY_IN_UI
}
