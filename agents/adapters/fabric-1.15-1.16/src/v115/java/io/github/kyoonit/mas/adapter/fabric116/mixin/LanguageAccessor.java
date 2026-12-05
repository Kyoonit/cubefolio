package io.github.kyoonit.mas.adapter.fabric116.mixin;

import java.util.Map;
import net.minecraft.locale.Language;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/**
 * Minecraft 1.15 keeps the translations every text component reads in the private map of its single
 * {@code Language}: the enumeration copies it before forcing the English data, to put it back after
 * ({@code GameCalls.englishNames}, source folder {@code v115}).
 */
@Mixin(Language.class)
public interface LanguageAccessor {
    @Accessor("storage")
    Map<String, String> mas$storage();
}
