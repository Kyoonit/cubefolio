package io.github.kyoonit.mas.adapter.fabric116.mixin;

import io.github.kyoonit.mas.adapter.fabric116.AgentHooks;
import net.minecraft.world.entity.animal.PolarBear;
import net.minecraft.world.level.Level;
import org.objectweb.asm.Opcodes;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Redirect;

/** The level {@code PolarBear.readAdditionalSaveData} casts to a server level: {@link AgentHooks#angerLevel}. */
@Mixin(PolarBear.class)
abstract class PolarBearAngerMixin {
    @Redirect(method = "readAdditionalSaveData", at = @At(value = "FIELD", opcode = Opcodes.GETFIELD,
            target = "Lnet/minecraft/world/entity/animal/PolarBear;level:Lnet/minecraft/world/level/Level;"))
    private Level mas$angerLevel(PolarBear self) {
        return AgentHooks.angerLevel(self.level);
    }
}
