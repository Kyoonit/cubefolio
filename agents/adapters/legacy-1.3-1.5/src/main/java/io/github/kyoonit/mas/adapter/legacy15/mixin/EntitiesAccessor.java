package io.github.kyoonit.mas.adapter.legacy15.mixin;

import java.util.Map;
import net.minecraft.entity.Entities;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The entity list's name to id table. 1.5.2 has neither {@code Entities.getId(String)} (1.8) nor
 * {@code Entities.getKeys()} (1.7): the types, their registration order and the spawn eggs are read
 * from these tables.
 */
@Mixin(Entities.class)
public interface EntitiesAccessor {
    @Accessor("KEY_TO_ID")
    static Map<String, Integer> mas$keyToId() {
        throw new AssertionError();
    }

    @Accessor("KEY_TO_TYPE")
    static Map<String, Class<?>> mas$keyToType() {
        throw new AssertionError();
    }
}
