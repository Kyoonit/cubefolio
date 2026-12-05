package io.github.kyoonit.mas.adapter.fabric1212.mixin;

import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Four hooks in the client; each does nothing unless the engine activated the agent. */
@Mixin(Minecraft.class)
public abstract class MinecraftMixin {
    @Inject(method = "runTick", at = @At("HEAD"))
    private void mas$loop(boolean advanceGameTime, CallbackInfo ci) {
        AgentHooks.onLoop((Minecraft) (Object) this);
    }

    /**
     * Once per frame on the render thread, after the game ran its queued render calls and before it
     * draws the frame ({@code GameRenderer.render(DeltaTracker, boolean)} in {@code runTick}, 1.21.2 to
     * 1.21.4): the studio's off-screen drawing happens here, outside any frame of the game.
     */
    @Inject(method = "runTick", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/renderer/GameRenderer;render(Lnet/minecraft/client/DeltaTracker;Z)V"))
    private void mas$renderFrame(boolean advanceGameTime, CallbackInfo ci) {
        AgentHooks.onRenderFrame();
    }

    @Inject(method = "stop", at = @At("HEAD"))
    private void mas$stop(CallbackInfo ci) {
        AgentHooks.onStopping();
    }

    @Inject(method = "close", at = @At("HEAD"))
    private void mas$close(CallbackInfo ci) {
        AgentHooks.onClosing();
    }
}
