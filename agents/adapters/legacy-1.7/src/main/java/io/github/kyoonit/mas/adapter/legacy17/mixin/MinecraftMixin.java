package io.github.kyoonit.mas.adapter.legacy17.mixin;

import io.github.kyoonit.mas.adapter.legacy17.Hooks;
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
     * Once per frame, on the render thread, just before the game draws its frame: the main
     * framebuffer is bound and off-screen drawing is allowed (the point the 1.8 agent uses; 1.7.10's
     * loop has the same shape).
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
}
