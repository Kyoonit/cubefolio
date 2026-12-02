package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.world.entity.monster.EnderMan;
import net.minecraft.world.level.Level;
import org.objectweb.asm.Opcodes;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** The level {@code EnderMan.readAdditionalSaveData} casts to a server level: {@link AgentHooks#angerLevel}. */
@Mixin(EnderMan.class)
abstract class EnderManAngerMixin {
    @Redirect(method = "readAdditionalSaveData", at = @At(value = "FIELD", opcode = Opcodes.GETFIELD,
            target = "Lnet/minecraft/world/entity/monster/EnderMan;level:Lnet/minecraft/world/level/Level;"))
    private Level mas$angerLevel(EnderMan self) {
        return AgentHooks.angerLevel(self.level);
    }
}
