package io.github.kyoonit.mas.adapter.fabric120;

import java.util.Map;
import net.minecraft.network.chat.contents.TranslatableContents;
import net.minecraft.world.item.CreativeModeTab;

/**
 * The id of a creative tab in 1.19.3 and 1.19.4, which keep their fourteen tabs in fields and
 * register none: the name the same tab has in the tab registry from 1.20 on, found by the key of the
 * tab's title (the same keys in the three versions), so that every version of the family names its
 * tabs alike. A title this table does not know is an error, never a guess.
 */
public final class TabIds {
    private static final Map<String, String> BY_TITLE_KEY = Map.ofEntries(
            Map.entry("itemGroup.buildingBlocks", "minecraft:building_blocks"),
            Map.entry("itemGroup.coloredBlocks", "minecraft:colored_blocks"),
            Map.entry("itemGroup.natural", "minecraft:natural_blocks"),
            Map.entry("itemGroup.functional", "minecraft:functional_blocks"),
            Map.entry("itemGroup.redstone", "minecraft:redstone_blocks"),
            Map.entry("itemGroup.hotbar", "minecraft:hotbar"),
            Map.entry("itemGroup.search", "minecraft:search"),
            Map.entry("itemGroup.tools", "minecraft:tools_and_utilities"),
            Map.entry("itemGroup.combat", "minecraft:combat"),
            Map.entry("itemGroup.foodAndDrink", "minecraft:food_and_drinks"),
            Map.entry("itemGroup.ingredients", "minecraft:ingredients"),
            Map.entry("itemGroup.spawnEggs", "minecraft:spawn_eggs"),
            Map.entry("itemGroup.op", "minecraft:op_blocks"),
            Map.entry("itemGroup.inventory", "minecraft:inventory"));

    private TabIds() {
    }

    /** The id of {@code tab}, read from the key of its title. */
    public static String byTitle(CreativeModeTab tab) {
        String id = null;
        if (tab.getDisplayName().getContents() instanceof TranslatableContents title) {
            id = BY_TITLE_KEY.get(title.getKey());
        }
        if (id == null) {
            throw new IllegalStateException("the creative tab \"" + tab.getDisplayName().getString()
                    + "\" has a title this agent cannot name");
        }
        return id;
    }
}
