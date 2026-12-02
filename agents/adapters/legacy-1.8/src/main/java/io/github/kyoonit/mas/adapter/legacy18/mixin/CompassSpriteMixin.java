package io.github.kyoonit.mas.adapter.legacy18.mixin;

import io.github.kyoonit.mas.adapter.legacy18.Hooks;
import net.minecraft.client.render.texture.CompassSprite;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import net.minecraft.client.render.texture.TextureUtil;
import net.minecraft.world.World;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/**
 * The 1.8 compass is an animated texture whose image follows the player: its 32 frames are the
 * needle's directions, and the game picks one from the player's position and look on every tick.
 * Frame 0, the one the atlas is uploaded with, is the needle the game shows for an angle of 0;
 * from 1.9 on, a compass nobody holds shows {@code compass_16}, half a turn away. Frame k of the
 * 1.8 strip is the same picture as {@code compass_kk} of 1.12.2, pixel for pixel.
 *
 * <p>While the studio drives the game, the compass is moved once to the frame the game itself
 * gives a needle at half a turn (angle π, the formula of {@code CompassSprite.tick}), then stays
 * there: the same picture as the compass at rest of 1.9 and later, so that a change between 1.8
 * and a later version is a change of texture (D-115). {@link TextureAtlasMixin} calls this right
 * after the atlas is stitched; the clock keeps frame 0, noon, which is already the image at rest
 * of later versions ({@code clock_00}).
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
            World world, double x, double z, double yaw, boolean itemFrame, boolean instant, CallbackInfo ci) {
        if (!Hooks.freezeAnimations()) {
            return;
        }
        ci.cancel();
        if (this.frames.isEmpty()) {
            return;
        }
        this.angle = Math.PI;
        this.angleDelta = 0.0D;
        int count = this.frames.size();
        // The game's own choice of image for an angle (CompassSprite.tick): frame 16 of 32.
        int frame = (int) ((this.angle / (Math.PI * 2.0D) + 1.0D) * count) % count;
        if (frame != this.activeFrame) {
            this.activeFrame = frame;
            TextureUtil.upload((int[][]) this.frames.get(frame), this.width, this.height, this.x, this.y, false, false);
        }
    }
}
