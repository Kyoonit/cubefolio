package io.github.kyoonit.mas.adapter.legacy18;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import net.minecraft.block.state.BlockState;
import net.minecraft.block.state.property.Property;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.entity.decoration.PaintingEntity__Motive;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.WorldSettings__GameMode;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * The calls of Minecraft 1.8 whose names or types differ in 1.8.9 (source variant {@code mc180}, D-57;
 * the other is {@code src/mc189}). Each method is the very call the shared code made before the
 * variants existed. In 1.8, Feather names two inner classes with {@code __} (the game's jar lost
 * their inner-class attributes), {@code BlockState.set} takes a raw property and
 * {@code Enchantment.getKeys()} an array of names.
 */
final class GameCalls {
    private GameCalls() {
    }

    /** The enchantment names of the game's registry, as {@code Enchantment.byKey} takes them. */
    static List<String> enchantmentKeys() {
        return Arrays.asList(Enchantment.getKeys());
    }

    /** The name each painting motive stores in {@code Motive}, in the game's order. */
    static List<String> paintingMotives() {
        List<String> names = new ArrayList<String>();
        for (PaintingEntity__Motive motive : PaintingEntity__Motive.values()) {
            names.add(motive.name);
        }
        return names;
    }

    /** The settings of a new flat creative world: seed 0, no structures, not hardcore. */
    static WorldSettings creativeFlatWorld() {
        return new WorldSettings(0L, WorldSettings__GameMode.CREATIVE, false, false, WorldGeneratorType.FLAT);
    }

    /** {@code state} with {@code property} set to {@code value}. */
    @SuppressWarnings({"rawtypes", "unchecked"})
    static BlockState with(BlockState state, Property property, Comparable<?> value) {
        return state.set(property, value);
    }
}
