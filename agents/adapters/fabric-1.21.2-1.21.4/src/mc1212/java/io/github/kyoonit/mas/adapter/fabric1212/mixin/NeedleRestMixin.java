package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
import net.minecraft.client.renderer.item.ClampedItemPropertyFunction;
import net.minecraft.client.renderer.item.ItemProperties;
import net.minecraft.client.renderer.item.ItemPropertyFunction;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/**
 * The needle of the compass and of the recovery compass ({@code angle}), and the dial of the clock
 * ({@code time}), follow the world: the player's position and look, the world spawn, the last
 * death, the time of day, and a wobble that moves with every game tick. Rendered with the studio's
 * player, the compass would change with the studio world, the session and the version, and an
 * update would show it as modified while its texture is the same (COMP-02, D-115).
 *
 * <p>While the studio drives the game, these three properties give 0, the value the game itself
 * gives an item nobody holds (no entity, no item frame): compass and recovery compass at rest
 * ({@code compass_16}, {@code recovery_compass_16}), clock at noon ({@code clock_00}). In 1.21.2 and
 * 1.21.3 (source variant {@code mc1212}) the model overrides read the property through
 * {@link ItemProperties#getProperty(ItemStack, ResourceLocation)} on every resolution
 * ({@code BakedOverrides.findOverride}), so the item scene, the enumeration and any other path see
 * the same state. Same rule as the 1.20.1, 1.21.4 and 26.x agents; the other properties (bow pull,
 * damage, shield...) are left to the game. {@code ItemPropertyFunction} is marked deprecated in
 * these versions but is the type {@code getProperty} returns (as in the 1.20.1 agent).
 */
@SuppressWarnings("deprecation")
@Mixin(ItemProperties.class)
abstract class NeedleRestMixin {
    @Unique
    private static final ClampedItemPropertyFunction MAS_AT_REST = (stack, level, entity, seed) -> 0.0F;

    @Inject(method = "getProperty", at = @At("RETURN"), cancellable = true)
    private static void mas$needleAtRest(
            ItemStack stack, ResourceLocation name, CallbackInfoReturnable<ItemPropertyFunction> result) {
        if (AgentHooks.isActive() && result.getReturnValue() != null && mas$isNeedle(stack.getItem(), name)) {
            result.setReturnValue(MAS_AT_REST);
        }
    }

    @Unique
    private static boolean mas$isNeedle(Item item, ResourceLocation name) {
        if (!"minecraft".equals(name.getNamespace())) {
            return false;
        }
        String path = name.getPath();
        if (item == Items.CLOCK) {
            return "time".equals(path);
        }
        return (item == Items.COMPASS || item == Items.RECOVERY_COMPASS) && "angle".equals(path);
    }
}
