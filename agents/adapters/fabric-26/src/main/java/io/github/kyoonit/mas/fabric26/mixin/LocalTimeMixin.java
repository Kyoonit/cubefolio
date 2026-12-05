package io.github.kyoonit.mas.fabric26.mixin;

import com.ibm.icu.text.DateFormat;
import io.github.kyoonit.mas.fabric26.AgentHooks;
import java.util.Date;
import net.minecraft.client.renderer.item.properties.select.LocalTime;
import org.spongepowered.asm.mixin.Final;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * The item model definitions of 26.x choose the chest and trapped chest items by the computer's
 * clock: property {@code minecraft:local_time}, pattern {@code MM-dd}, Christmas texture on
 * {@code 12-24}, {@code 12-25} and {@code 12-26}. {@link ChristmasChestMixin} only covers the chest
 * block renderer and the block model property {@code is_xmas}. A collection must not depend on the day it was
 * rendered (D-115), so while the agent is active the property reads a fixed instant instead of now:
 * 1 July 2000 at noon UTC, an ordinary day in every time zone (the ordinary chest), formatted by the
 * property's own pattern, locale and time zone. A resource pack could ask for any other pattern: it
 * gets the same fixed instant, never the current one. Same rule as the 1.21.2 to 1.21.11 agents;
 * {@code LocalTime} is the same class in every 26.x version built here.
 */
@Mixin(LocalTime.class)
abstract class LocalTimeMixin {
    /** 2000-07-01T12:00:00Z. */
    @Unique
    private static final long MAS_FIXED_INSTANT = 962452800000L;

    @Shadow
    @Final
    private DateFormat parsedFormat;

    @Inject(method = "update", at = @At("HEAD"), cancellable = true)
    private void mas$fixedDay(CallbackInfoReturnable<String> result) {
        if (AgentHooks.isActive()) {
            result.setReturnValue(parsedFormat.format(new Date(MAS_FIXED_INSTANT)));
        }
    }
}
