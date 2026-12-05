package io.github.kyoonit.mas.adapter.legacy15;

/**
 * No entity hitboxes before 1.4.4 (F3+B): nothing to turn off during an entity pass (src/hitbox has
 * them).
 */
final class Hitboxes {
    private Hitboxes() {
    }

    static boolean shown() {
        return false;
    }

    static void show(boolean shown) {
        // nothing to show
    }
}
