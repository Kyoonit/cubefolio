package io.github.kyoonit.mas.adapter.legacy18;

import java.util.ArrayList;
import java.util.List;
import net.minecraft.block.state.BlockState;
import net.minecraft.block.state.property.Property;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.entity.decoration.PaintingEntity;
import net.minecraft.resource.Identifier;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * The calls of Minecraft 1.8.9 whose names or types differ from 1.8 (source variant {@code mc189},
 * D-57; the other is {@code src/mc180}). In 1.8.9 the inner classes are real inner classes
 * ({@code PaintingEntity.Motive}, {@code WorldSettings.GameMode}), {@code BlockState.set} is generic
 * and {@code Enchantment.getKeys()} returns the registry's identifiers.
 */
final class GameCalls {
    private GameCalls() {
    }

    /**
     * The enchantment names of the game's registry, as {@code Enchantment.byKey} takes them: the
     * identifier in text ({@code minecraft:protection}), which {@code byKey} parses back.
     */
    static List<String> enchantmentKeys() {
        List<String> keys = new ArrayList<String>();
        for (Identifier key : Enchantment.getKeys()) {
            keys.add(key.toString());
        }
        return keys;
    }

    /** The name each painting motive stores in {@code Motive}, in the game's order. */
    static List<String> paintingMotives() {
        List<String> names = new ArrayList<String>();
        for (PaintingEntity.Motive motive : PaintingEntity.Motive.values()) {
            names.add(motive.name);
        }
        return names;
    }

    /** The settings of a new flat creative world: seed 0, no structures, not hardcore. */
    static WorldSettings creativeFlatWorld() {
        return new WorldSettings(0L, WorldSettings.GameMode.CREATIVE, false, false, WorldGeneratorType.FLAT);
    }

    /** {@code state} with {@code property} set to {@code value}. */
    @SuppressWarnings({"rawtypes", "unchecked"})
    static BlockState with(BlockState state, Property property, Comparable<?> value) {
        return state.set(property, (Comparable) value);
    }
}
