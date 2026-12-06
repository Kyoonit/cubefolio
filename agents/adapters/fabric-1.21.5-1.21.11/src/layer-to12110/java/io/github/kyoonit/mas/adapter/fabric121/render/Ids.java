package io.github.kyoonit.mas.adapter.fabric121.render;

import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;

/**
 * The game's resource identifiers, 1.21.10 and earlier: {@code ResourceLocation} (1.21.11 renamed it
 * {@code Identifier}). The shared code holds them in {@code var} locals only.
 */
final class Ids {
    private Ids() {
    }

    /** The identifier written {@code text}; a {@code RuntimeException} when it is not one. */
    static ResourceLocation parse(String text) {
        return ResourceLocation.parse(text);
    }

    /** The identifier written {@code text}, or null when it is not one. */
    static ResourceLocation tryParse(String text) {
        return ResourceLocation.tryParse(text);
    }

    /** The identifier of a registry key, as text. */
    static String name(ResourceKey<?> key) {
        return key.location().toString();
    }
}
