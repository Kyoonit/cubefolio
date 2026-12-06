package io.github.kyoonit.mas.adapter.fabric1205.mixin;

import io.github.kyoonit.mas.adapter.fabric1205.AgentHooks;
import net.minecraft.client.renderer.blockentity.ChestRenderer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.ModifyArg;

/**
 * Minecraft 1.20.5 to 1.21.1 draw chests with the Christmas texture from 24 to 26 December, by the
 * computer's calendar read when the chest renderer is built ({@code xmasTextures}). A collection
 * must not depend on the day it was rendered, so while the agent is active the material chosen is
 * always the ordinary chest's, for the block and for the item (drawn by the same renderer).
 */
@Mixin(ChestRenderer.class)
abstract class ChristmasChestMixin {
    @ModifyArg(method = "render", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/renderer/Sheets;chooseMaterial(Lnet/minecraft/world/level/block/entity/BlockEntity;"
                    + "Lnet/minecraft/world/level/block/state/properties/ChestType;Z)"
                    + "Lnet/minecraft/client/resources/model/Material;"),
            index = 2)
    private boolean mas$noChristmasChest(boolean christmas) {
        return christmas && !AgentHooks.isActive();
    }
}
