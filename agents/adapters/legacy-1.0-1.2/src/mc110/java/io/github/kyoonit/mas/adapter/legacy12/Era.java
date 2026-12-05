package io.github.kyoonit.mas.adapter.legacy12;

import java.util.ArrayList;
import java.util.List;
import net.minecraft.entity.Entities;
import net.minecraft.entity.mob.MobEntity;
import net.minecraft.item.Item;
import net.minecraft.locale.Language;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * What Minecraft 1.1 to 1.2.5 have and 1.0 has not (source variant mc110; src/mc100 holds the 1.0
 * one): superflat worlds, languages, spawn eggs, a head turned apart from the body, items drawn in
 * two tinted passes.
 */
final class Era {
    private Era() {
    }

    /** The studio world: superflat (one bedrock layer, two of dirt, grass), no structures, seed 0. */
    static WorldSettings studioWorld(int gameMode) {
        return new WorldSettings(0L, gameMode, false, false, WorldGeneratorType.FLAT);
    }

    /** The codes of the game's languages. */
    static List<String> languages() {
        List<String> languages = new ArrayList<String>();
        for (Object code : Language.getInstance().getLanguages().keySet()) {
            languages.add((String) code);
        }
        return languages;
    }

    /** Whether the language in use is American English (the names are read in it). */
    static boolean englishLoaded() {
        return "en_US".equalsIgnoreCase(Language.getInstance().getCurrentCode());
    }

    /** Whether the game's spawn egg table lists this numeric entity id. */
    static boolean spawnEgg(int numericId) {
        return Entities.SPAWN_EGG_DATA.containsKey(numericId);
    }

    static void headYaw(MobEntity living, float yaw) {
        living.headYaw = yaw;
        living.lastHeadYaw = yaw;
    }

    /** Whether ItemRenderer draws this item in two passes (potions, spawn eggs, leather armour later). */
    static boolean layered(Item item) {
        return item.isLayered();
    }

    /** The colour ItemRenderer multiplies a pass of the item by. */
    static int tint(Item item, int meta, int pass) {
        return item.getColorTint(meta, pass);
    }
}
