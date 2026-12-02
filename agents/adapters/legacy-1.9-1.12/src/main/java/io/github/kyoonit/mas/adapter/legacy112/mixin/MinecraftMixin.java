package io.github.kyoonit.mas.adapter.legacy112.mixin;

import io.github.kyoonit.mas.adapter.legacy112.Hooks;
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
     * framebuffer is bound and off-screen drawing is allowed (proved in wave 01, same point).
     */
    @Inject(method = "runGame", at = @At(value = "INVOKE",
            target = "Lnet/minecraft/client/render/GameRenderer;render(FJ)V"))
    private void mas$renderFrame(CallbackInfo ci) {
        Hooks.renderFrame();
    }

    /** The game is shutting down (window closed, quit, crash, or our own request). */
    @Inject(method = "shutdown", at = @At("HEAD"))
    private void mas$shutdown(CallbackInfo ci) {
        Hooks.clientStopping(crashed);
    }
}
