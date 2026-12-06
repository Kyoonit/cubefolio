package io.github.kyoonit.mas.adapter.fabric121.render;

import net.minecraft.nbt.CompoundTag;
import net.minecraft.world.entity.Entity;

/**
 * The saved data of an entity, read and written as the {@code /data} command does, 1.21.5: straight
 * into compound tags ({@code TagValueOutput} and its problem collector came with 1.21.6). A load the
 * game refuses throws; a value it cannot read is skipped, which the caller's check that every fragment
 * is saved back catches.
 */
final class EntityData {
    private final Entity entity;
    private String problems;

    EntityData(Entity entity) {
        this.entity = entity;
    }

    /** What the entity saves ({@code saveWithoutId}). */
    CompoundTag save() {
        return entity.saveWithoutId(new CompoundTag());
    }

    /** Loads {@code data} into the entity ({@code load}). */
    void load(CompoundTag data) {
        try {
            entity.load(data);
        } catch (RuntimeException failure) {
            problems = failure.toString();
        }
    }

    /** The problem the game reported so far, or null when it reported none. */
    String problems() {
        return problems;
    }
}
