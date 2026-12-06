package io.github.kyoonit.mas.adapter.legacy15.mixin;

import io.github.kyoonit.mas.adapter.legacy15.Hooks;
import net.minecraft.client.render.texture.CompassSprite;
import net.minecraft.client.render.texture.Texture;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import net.minecraft.world.World;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * The 1.5.2 compass is an animated texture whose image follows the player, as in 1.7.10 and 1.8:
 * its 32 frames are the needle's directions. While the studio drives the game, the compass is moved
 * once to the frame the game itself gives a needle at half a turn (angle π, the formula of
 * {@code CompassSprite.tick}), then stays there: the picture of the compass at rest of 1.9 and later
 * ({@code compass_16}), as the 1.8 agent does (D-115). {@link TextureAtlasMixin} calls this right
 * after the item atlas is stitched; the clock keeps frame 0, noon.
 */
@Mixin(CompassSprite.class)
public abstract class CompassSpriteMixin extends TextureAtlasSprite {
    @Shadow
    public double angle;

    @Shadow
    public double angleDelta;

    protected CompassSpriteMixin(String name) {
        super(name);
    }

    @Inject(method = "tick(Lnet/minecraft/world/World;DDDZZ)V", at = @At("HEAD"), cancellable = true)
    private void mas$needleAtRest(
            World world, double x, double z, double yaw, boolean findSpawnPoint, boolean instant, CallbackInfo ci) {
        if (!Hooks.freezeAnimations()) {
            return;
        }
        ci.cancel();
        if (this.frames == null || this.frames.isEmpty()) {
            return;
        }
        this.angle = Math.PI;
        this.angleDelta = 0.0D;
        int count = this.frames.size();
        // The game's own choice of image for an angle (CompassSprite.tick): frame 16 of 32.
        int frame = (int) ((this.angle / (Math.PI * 2.0D) + 1.0D) * count) % count;
        if (frame != this.activeFrame) {
            this.activeFrame = frame;
            this.meta.transferFromTexture(this.x, this.y, (Texture) this.frames.get(frame), this.rotated);
        }
    }
}
