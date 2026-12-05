package io.github.kyoonit.mas.adapter.fabric121.mixin;

import io.github.kyoonit.mas.adapter.fabric121.AgentHooks;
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
     * Once per frame on the render thread, after the game ran its pending GPU tasks (readback
     * completions) and cleared its main target, just before it draws the frame: off-screen drawing
     * is allowed here. 1.21.5 to 1.21.11 have no {@code renderFrame} method; the frame is drawn from
     * {@code runTick} itself.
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
