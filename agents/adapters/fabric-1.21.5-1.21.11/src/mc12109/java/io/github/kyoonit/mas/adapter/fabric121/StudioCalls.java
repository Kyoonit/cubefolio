package io.github.kyoonit.mas.adapter.fabric121;

import net.minecraft.SharedConstants;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;

/**
 * What the studio world needs from the game and differs between the variants, 1.21.9 and 1.21.10:
 * the game rules of {@code net.minecraft.world.level.GameRules}, keyed {@code RULE_DAYLIGHT} and the
 * like, with the {@code spawnMonsters} rule 1.21.9 added.
 */
final class StudioCalls {
    private StudioCalls() {
    }

    /** The game's version name ({@code 1.21.10}). */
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
        rules.getRule(GameRules.RULE_DAYLIGHT).set(false, server);
        rules.getRule(GameRules.RULE_WEATHER_CYCLE).set(false, server);
        rules.getRule(GameRules.RULE_DOMOBSPAWNING).set(false, server);
        rules.getRule(GameRules.RULE_SPAWN_MONSTERS).set(false, server);
        rules.getRule(GameRules.RULE_RANDOMTICKING).set(0, server);
    }
}
