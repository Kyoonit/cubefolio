package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.animal.Fox;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * In Minecraft 1.15, {@code Fox.readAdditionalSaveData} ends with {@code setTargetGoals()}, which adds
 * the target goals that {@code registerGoals} creates only in a server level: on the client they are
 * null and {@code GoalSelector.addGoal} fails ({@code WrappedGoal.hashCode}), so the game cannot load
 * any data into a fox of the client level ("Loading entity NBT"; the vanilla client never does).
 * 1.16 calls it only in a server level; the studio creates its entities in the client level and loads
 * their variant data: while the agent is active, the call is skipped there as 1.16 does (the goals
 * are AI, nothing drawn). Anywhere else the game's call is unchanged (wave U5, source folder
 * {@code v115}).
 */
@Mixin(Fox.class)
abstract class FoxGoalsMixin {
    @Shadow
    private void setTargetGoals() {
        throw new AssertionError("shadowed");
    }

    @Redirect(method = "readAdditionalSaveData(Lnet/minecraft/nbt/CompoundTag;)V", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/world/entity/animal/Fox;setTargetGoals()V"))
    private void mas$targetGoals(Fox fox) {
        if (AgentHooks.isActive() && !(fox.level instanceof ServerLevel)) {
            return;
        }
        setTargetGoals();
    }
}
