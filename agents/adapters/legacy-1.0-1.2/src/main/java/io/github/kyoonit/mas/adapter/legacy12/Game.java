package io.github.kyoonit.mas.adapter.legacy12;

import io.github.kyoonit.mas.adapter.legacy12.mixin.MinecraftAccessor;
import net.minecraft.client.Minecraft;

/** The game's client object: before 1.3 {@code Minecraft} has no public {@code getInstance()}. */
final class Game {
    private Game() {
    }

    static Minecraft mc() {
        Minecraft mc = MinecraftAccessor.mas$instance();
        if (mc == null) {
            throw new IllegalStateException("the game's client object does not exist yet");
        }
        return mc;
    }
}
