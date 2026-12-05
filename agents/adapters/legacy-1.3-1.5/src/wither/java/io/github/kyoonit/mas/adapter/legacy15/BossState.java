package io.github.kyoonit.mas.adapter.legacy15;

import net.minecraft.client.gui.BossBar;

/**
 * The boss bar's state from 1.4.2 (the static fields of {@code BossBar}, which the dragon's and the
 * wither's renderers set when drawn): saved before an entity pass and put back after it, so a portrait
 * leaves no bar on the game's screen. 1.3 keeps the dragon instead (src/mc130).
 */
final class BossState {
    private final float health;
    private final int timer;
    private final String name;
    private final boolean sky;

    private BossState() {
        health = BossBar.health;
        timer = BossBar.timer;
        name = BossBar.name;
        sky = BossBar.modifiesSkyColor;
    }

    static BossState save() {
        return new BossState();
    }

    void restore() {
        BossBar.health = health;
        BossBar.timer = timer;
        BossBar.name = name;
        BossBar.modifiesSkyColor = sky;
    }
}
