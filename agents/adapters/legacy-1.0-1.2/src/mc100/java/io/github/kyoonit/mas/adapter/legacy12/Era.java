package io.github.kyoonit.mas.adapter.legacy12;

import java.util.Collections;
import java.util.List;
import net.minecraft.entity.mob.MobEntity;
import net.minecraft.item.Item;
import net.minecraft.world.WorldSettings;

/**
 * Minecraft 1.0 (source variant mc100; src/mc110 holds 1.1 to 1.2.5): no superflat world, one
 * language, no spawn egg, no head turned apart from the body, every item drawn in one pass.
 */
final class Era {
    private Era() {
    }

    /**
     * The studio world: the default terrain (superflat came with 1.1), no structures, seed 0. What
     * the studio draws does not depend on the terrain: portraits and icons are drawn off the world.
     */
    static WorldSettings studioWorld(int gameMode) {
        return new WorldSettings(0L, gameMode, false, false);
    }

    /** 1.0 has American English only (Language reads /lang/en_US.lang, no language list). */
    static List<String> languages() {
        return Collections.singletonList("en_US");
    }

    static boolean englishLoaded() {
        return true;
    }

    /** No spawn egg before 1.1. */
    static boolean spawnEgg(int numericId) {
        return false;
    }

    /** No head yaw before 1.1: the head follows the body. */
    static void headYaw(MobEntity living, float yaw) {
    }

    /** One pass for every item before 1.1. */
    static boolean layered(Item item) {
        return false;
    }

    /** The colour ItemRenderer multiplies the item by (one pass before 1.1). */
    static int tint(Item item, int meta, int pass) {
        return pass == 0 ? item.getColorTint(meta) : 0xFFFFFF;
    }
}
