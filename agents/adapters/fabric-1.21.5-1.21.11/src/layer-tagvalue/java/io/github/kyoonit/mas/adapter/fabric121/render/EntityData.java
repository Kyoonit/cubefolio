package io.github.kyoonit.mas.adapter.fabric121.render;

import net.minecraft.nbt.CompoundTag;
import net.minecraft.util.ProblemReporter;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.storage.TagValueInput;
import net.minecraft.world.level.storage.TagValueOutput;

/**
 * The saved data of an entity, read and written as the {@code /data} command does, 1.21.6 and later:
 * through the game's {@code TagValueOutput} and {@code TagValueInput}, which report the problems of
 * a load to a collector instead of logging them.
 */
final class EntityData {
    private final Entity entity;
    private final ProblemReporter.Collector reporter;

    EntityData(Entity entity) {
        this.entity = entity;
        this.reporter = new ProblemReporter.Collector(entity.problemPath());
    }

    /** What the entity saves ({@code saveWithoutId}). */
    CompoundTag save() {
        TagValueOutput output = TagValueOutput.createWithContext(reporter, entity.registryAccess());
        entity.saveWithoutId(output);
        return output.buildResult();
    }

    /** Loads {@code data} into the entity ({@code load}). */
    void load(CompoundTag data) {
        entity.load(TagValueInput.create(reporter, entity.registryAccess(), data));
    }

    /** The problems the game reported so far, or null when it reported none. */
    String problems() {
        boolean[] found = {false};
        reporter.forEach((path, problem) -> found[0] = true);
        return found[0] ? reporter.getTreeReport() : null;
    }
}
