package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Atlases;
import net.minecraft.client.render.texture.TextureManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * Once a session's frame is fixed ({@link Atlases}), the dynamic textures are no longer ticked nor
 * uploaded; a reload of the atlases' images (texture pack) is followed by the fixed frame again.
 * Outside a session nothing changes ({@link Atlases#frozen} stays false).
 */
@Mixin(TextureManager.class)
public abstract class TextureManagerMixin {
    @Inject(method = "tick()V", at = @At("HEAD"), cancellable = true)
    private void mas$frozen(CallbackInfo ci) {
        if (Atlases.frozen()) {
            ci.cancel();
        }
    }

    @Inject(method = "reload()V", at = @At("TAIL"))
    private void mas$reloaded(CallbackInfo ci) {
        Atlases.reloaded((TextureManager) (Object) this);
    }
}
