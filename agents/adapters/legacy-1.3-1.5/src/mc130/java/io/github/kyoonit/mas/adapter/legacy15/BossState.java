package io.github.kyoonit.mas.adapter.legacy15;

import net.minecraft.client.render.entity.EnderDragonRenderer;
import net.minecraft.entity.mob.monster.boss.EnderDragonEntity;

/**
 * The boss bar's state in 1.3: the dragon the renderer last drew ({@code EnderDragonRenderer.dragon},
 * which the GUI shows and clears), saved before an entity pass and put back after it, so a portrait
 * leaves no bar on the game's screen. 1.4.2 and later keep the fields of {@code BossBar} (src/wither).
 */
final class BossState {
    private final EnderDragonEntity dragon;

    private BossState() {
        dragon = EnderDragonRenderer.dragon;
    }

    static BossState save() {
        return new BossState();
    }

    void restore() {
        EnderDragonRenderer.dragon = dragon;
    }
}
