package io.github.kyoonit.mas.adapter.fabric121.render;

import net.minecraft.resources.Identifier;
import net.minecraft.resources.ResourceKey;

/**
 * The game's resource identifiers, 1.21.11: {@code Identifier} (1.21.10 and earlier name the same
 * class {@code ResourceLocation}). The shared code holds them in {@code var} locals only.
 */
final class Ids {
    private Ids() {
    }

    /** The identifier written {@code text}; a {@code RuntimeException} when it is not one. */
    static Identifier parse(String text) {
        return Identifier.parse(text);
    }

    /** The identifier written {@code text}, or null when it is not one. */
    static Identifier tryParse(String text) {
        return Identifier.tryParse(text);
    }

    /** The identifier of a registry key, as text. */
    static String name(ResourceKey<?> key) {
        return key.identifier().toString();
    }
}
