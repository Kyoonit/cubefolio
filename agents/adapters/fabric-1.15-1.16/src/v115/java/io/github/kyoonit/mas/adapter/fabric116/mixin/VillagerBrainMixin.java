package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.npc.Villager;
import net.minecraft.world.level.Level;
import org.objectweb.asm.Opcodes;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/**
 * In Minecraft 1.15, {@code Villager.readAdditionalSaveData} ends with
 * {@code refreshBrain((ServerLevel) this.level)} without a check, so the game cannot load any data into
 * a villager of the client level (the cast fails: "Loading entity NBT"; the vanilla client never
 * does). 1.15.1 added {@code if (this.level instanceof ServerLevel)} around the call. The studio
 * creates its entities in the client level and loads their variant data: while the agent is active,
 * for a villager outside a server level, the level read there is {@code null} (the cast lets it
 * through, the 1.15.1 check sees no server level) and the brain refresh is skipped, as 1.15.1 and
 * later skip it on the client (the brain is AI, nothing drawn). Anywhere else, and in a server level,
 * the game's own code runs unchanged (wave U5, source folder {@code v115}).
 */
@Mixin(Villager.class)
abstract class VillagerBrainMixin {
    @Redirect(method = "readAdditionalSaveData(Lnet/minecraft/nbt/CompoundTag;)V", at = @At(value = "FIELD",
            opcode = Opcodes.GETFIELD,
            target = "Lnet/minecraft/world/entity/npc/Villager;level:Lnet/minecraft/world/level/Level;"))
    private Level mas$brainLevel(Villager villager) {
        return mas$studioClient(villager) ? null : villager.level;
    }

    @Redirect(method = "readAdditionalSaveData(Lnet/minecraft/nbt/CompoundTag;)V", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/world/entity/npc/Villager;refreshBrain(Lnet/minecraft/server/level/ServerLevel;)V"))
    private void mas$refreshBrain(Villager villager, ServerLevel level) {
        if (mas$studioClient(villager)) {
            return;
        }
        villager.refreshBrain(level);
    }

    private static boolean mas$studioClient(Villager villager) {
        return AgentHooks.isActive() && !(villager.level instanceof ServerLevel);
    }
}
