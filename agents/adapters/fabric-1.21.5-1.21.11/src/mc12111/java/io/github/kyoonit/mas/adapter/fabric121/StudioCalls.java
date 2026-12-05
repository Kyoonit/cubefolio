package io.github.kyoonit.mas.adapter.fabric121;

import net.minecraft.SharedConstants;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.gamerules.GameRules;

/**
 * What the studio world needs from the game and differs between the variants, 1.21.11: the game
 * rules moved to {@code net.minecraft.world.level.gamerules} and are set by name
 * ({@code ADVANCE_TIME}, {@code SPAWN_MOBS} and the like).
 */
final class StudioCalls {
    private StudioCalls() {
    }

    /** The game's version name ({@code 1.21.11}). */
    static String versionName() {
        return SharedConstants.getCurrentVersion().name();
    }

    /** The settings of a new studio world: creative, peaceful, cheats on, default rules and data packs. */
    static LevelSettings levelSettings(String name) {
        return new LevelSettings(name, GameType.CREATIVE, false, Difficulty.PEACEFUL, true,
                new GameRules(WorldDataConfiguration.DEFAULT.enabledFeatures()), WorldDataConfiguration.DEFAULT);
    }

    /** Server thread. Stops time, weather, mob spawning and random ticks. */
    static void freezeRules(MinecraftServer server) {
        GameRules rules = server.overworld().getGameRules();
        rules.set(GameRules.ADVANCE_TIME, false, server);
        rules.set(GameRules.ADVANCE_WEATHER, false, server);
        rules.set(GameRules.SPAWN_MOBS, false, server);
        rules.set(GameRules.SPAWN_MONSTERS, false, server);
        rules.set(GameRules.RANDOM_TICK_SPEED, 0, server);
    }
}
