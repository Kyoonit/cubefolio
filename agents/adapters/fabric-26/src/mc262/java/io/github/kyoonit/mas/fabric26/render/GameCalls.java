package io.github.kyoonit.mas.fabric26.render;

import com.mojang.blaze3d.vertex.PoseStack;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.renderer.GlobalSettingsUniform;
import net.minecraft.core.Direction;
import net.minecraft.world.level.block.BedBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.Vec3;
import org.joml.Quaternionfc;

/**
 * The calls outside the GPU abstraction that differ inside the 26.x family, as Minecraft 26.2 has
 * them (wave 05, lot A1, compared with {@code javap}): {@code PoseStack.mulPose} (26.3:
 * {@code rotate}), {@code BedBlock} (26.3: {@code AbstractBedBlock}, parent of the straw bed),
 * {@code GameRenderer.render(DeltaTracker, boolean)} (26.3: no argument) and a global settings
 * uniform that reads the partial tick from a {@code DeltaTracker} (26.3: a float). Same operations,
 * same values.
 */
public final class GameCalls {
    /**
     * The call of {@code Minecraft.renderFrame} that draws the frame: the studio's off-screen drawing
     * happens just before it (MinecraftMixin), after the game ran its pending GPU tasks, as in 26.3.
     */
    public static final String FRAME_RENDER_CALL =
            "Lnet/minecraft/client/renderer/GameRenderer;render(Lnet/minecraft/client/DeltaTracker;Z)V";

    private GameCalls() {
    }

    /** Applies {@code rotation} to the last pose of {@code pose}. */
    static void rotate(PoseStack pose, Quaternionfc rotation) {
        pose.mulPose(rotation);
    }

    /** True for the game's beds. */
    static boolean isBed(Block block) {
        return block instanceof BedBlock;
    }

    /** The direction from the bed part {@code state} to its other part. */
    static Direction bedConnectedDirection(BlockState state) {
        return BedBlock.getConnectedDirection(state);
    }

    /**
     * The global shader settings of a studio pass: screen size {@code width × height}, game time 0,
     * partial tick 0 ({@link DeltaTracker#ZERO}), no menu blur, no camera.
     */
    static void updateGlobals(GlobalSettingsUniform globals, int width, int height, double glintStrength,
            boolean rgss) {
        globals.update(width, height, glintStrength, 0L, DeltaTracker.ZERO, 0, Vec3.ZERO, rgss);
    }
}
