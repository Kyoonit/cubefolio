package io.github.kyoonit.mas.adapter.legacy12.mixin;

import java.util.Map;
import net.minecraft.entity.Entities;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * The entity list's tables. These versions have neither {@code Entities.getId(String)} (1.8) nor
 * {@code Entities.getKeys()} (1.7): the types and their registration order are read from these tables.
 * The name to id table (KEY_TO_ID) came with 1.2: a name's id is its type's, the two tables every
 * version from 1.0 has.
 */
@Mixin(Entities.class)
public interface EntitiesAccessor {
    @Accessor("TYPE_TO_ID")
    static Map<Class<?>, Integer> mas$typeToId() {
        throw new AssertionError();
    }

    @Accessor("KEY_TO_TYPE")
    static Map<String, Class<?>> mas$keyToType() {
        throw new AssertionError();
    }
}
