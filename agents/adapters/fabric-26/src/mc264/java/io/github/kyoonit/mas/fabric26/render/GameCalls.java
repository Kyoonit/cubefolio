package io.github.kyoonit.mas.fabric26.render;

import com.mojang.blaze3d.vertex.PoseStack;
import net.minecraft.client.renderer.GlobalSettingsUniform;
import net.minecraft.core.Direction;
import net.minecraft.world.level.block.AbstractBedBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.Vec3;
import org.joml.Quaternionfc;

/**
 * The calls outside the GPU abstraction that differ inside the 26.x family, as Minecraft 26.4 has them
 * from its snapshot 6: the same as 26.3 (wave 03 build of 26.4-pre-2, wave U4 for the series).
 */
public final class GameCalls {
    /**
     * The call of {@code Minecraft.renderFrame} that draws the frame: the studio's off-screen drawing
     * happens just before it (MinecraftMixin). Without argument, as in 26.3.
     */
    public static final String FRAME_RENDER_CALL = "Lnet/minecraft/client/renderer/GameRenderer;render()V";

    private GameCalls() {
    }

    /** Applies {@code rotation} to the last pose of {@code pose}. */
    static void rotate(PoseStack pose, Quaternionfc rotation) {
        pose.rotate(rotation);
    }

    /** True for the game's beds (beds and straw beds). */
    static boolean isBed(Block block) {
        return block instanceof AbstractBedBlock;
    }

    /** The direction from the bed part {@code state} to its other part. */
    static Direction bedConnectedDirection(BlockState state) {
        return AbstractBedBlock.getConnectedDirection(state);
    }

    /**
     * The global shader settings of a studio pass: screen size {@code width × height}, game time 0,
     * partial tick 0, no menu blur, no camera.
     */
    static void updateGlobals(GlobalSettingsUniform globals, int width, int height, double glintStrength,
            boolean rgss) {
        globals.update(width, height, glintStrength, 0L, 0.0F, 0, Vec3.ZERO, rgss);
    }
}
