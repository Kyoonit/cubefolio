package io.github.kyoonit.mas.adapter.legacy12.mixin;

import io.github.kyoonit.mas.adapter.legacy12.Hooks;
import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Hooks in the client; all return at once unless the engine launched the game for a session. */
@Mixin(Minecraft.class)
public abstract class MinecraftMixin {
    @Shadow
    private boolean crashed;

    /** Once per client loop iteration (game thread). */
    @Inject(method = "runGame", at = @At("HEAD"))
    private void mas$loop(CallbackInfo ci) {
        Hooks.loop();
    }

    /**
     * Once per frame, on the render thread, just before the game draws its frame: the window's
     * framebuffer is bound and off-screen drawing is allowed (the point the 1.8 agent uses; the loop
     * of 1.2.5 has the same shape).
     */
    @Inject(method = "runGame", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/render/GameRenderer;render(F)V"))
    private void mas$renderFrame(CallbackInfo ci) {
        Hooks.renderFrame();
    }

    /** The game is shutting down (window closed, quit, crash, or our own request). */
    @Inject(method = "shutdown", at = @At("HEAD"))
    private void mas$shutdown(CallbackInfo ci) {
        Hooks.clientStopping(crashed);
    }

    /**
     * The game has closed (and saved) its world, on the game thread: before 1.3 no server thread
     * saves it, so the exit guard is armed only now.
     */
    @Inject(method = "shutdown", at = @At(value = "INVOKE", shift = At.Shift.AFTER,
            target = "Lnet/minecraft/client/Minecraft;setWorld(Lnet/minecraft/world/World;)V"))
    private void mas$worldClosed(CallbackInfo ci) {
        Hooks.worldClosed(crashed);
    }
}
