package io.github.kyoonit.mas.adapter.fabric1205.mixin;

import io.github.kyoonit.mas.adapter.fabric1205.AgentHooks;
import net.minecraft.client.renderer.blockentity.ChestRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.ModifyArg;

/**
 * The fabric-1.20.5-1.21.1 family's ChristmasChestMixin on NeoForge (D-228), same name and same effect: while the
 * agent is active the chest material is never the Christmas one, whatever the computer's calendar.
 * NeoForge moves the vanilla {@code Sheets.chooseMaterial(blockEntity, type, xmasTextures)} call of
 * {@code ChestRenderer.render} into a method of its own, {@code getMaterial} (its patch of
 * ChestRenderer, NeoForge 20.6 to 21.5): the Fabric mixin finds no call in {@code render} there and the
 * game stops, so this one modifies the same argument of the same call in {@code getMaterial}.
 */
@Mixin(ChestRenderer.class)
abstract class ChristmasChestMixin {
    @ModifyArg(method = "getMaterial", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/renderer/Sheets;chooseMaterial(Lnet/minecraft/world/level/block/entity/BlockEntity;"
                    + "Lnet/minecraft/world/level/block/state/properties/ChestType;Z)"
                    + "Lnet/minecraft/client/resources/model/Material;"),
            index = 2)
    private boolean mas$noChristmasChest(boolean christmas) {
        return christmas && !AgentHooks.isActive();
    }
}
