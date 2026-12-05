package io.github.kyoonit.mas.adapter.legacy12;

import io.github.kyoonit.mas.adapter.legacy12.mixin.TextureManagerAccessor;
import java.util.List;
import java.util.Random;
import net.minecraft.block.Block;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.texture.ClockSprite;
import net.minecraft.client.render.texture.CompassSprite;
import net.minecraft.client.render.texture.DynamicTexture;
import net.minecraft.client.render.texture.FireSprite;
import net.minecraft.client.render.texture.LavaSideSprite;
import net.minecraft.client.render.texture.LavaSprite;
import net.minecraft.client.render.texture.NetherPortalSprite;
import net.minecraft.client.render.texture.WaterSideSprite;
import net.minecraft.client.render.texture.WaterSprite;

/**
 * The fixed frames of the animated textures (D-115). Before 1.5 there are no animation files: the
 * game draws water, lava, fire and the portal by code into the block atlas, one tick after another
 * from its own state, with {@code Math.random()} (the portal with its own seeded frames), and the
 * compass and the clock into the item atlas from the world and the player.
 *
 * <p>For a studio session each procedural texture shows one frame computed by the game's own code,
 * by the rule of legacy-1.3-1.5 ({@code Atlases}, D-198), so that a texture whose code did not change
 * from 1.2.5 to 1.3.1 shows the same frame on both sides: a new instance of the same texture, made
 * by the game's constructor, without anaglyph, ticked {@value #WARM_UP_TICKS} times with a random
 * source of its own seeded with {@value #SEED} ({@link Hooks#textureRandom}); its pixels become the
 * game's texture's, which never ticks again during the session (the game's texture manager still
 * uploads them on every tick). The frame is the same in every session and does not depend on how
 * long the game ran before. 256 ticks is enough for the water and the fire to fill their cells, and
 * a multiple of the portal's 32 frames, which then shows its frame 0. The compass and the clock tick
 * on, their angle held at rest and at noon ({@link Hooks#compassAngle}, {@link Hooks#clockAngle}).
 * A dynamic texture this agent does not know has no fixed frame: the studio then fails
 * ({@link #freeze}), as legacy-1.3-1.5's does.
 */
final class AnimatedTextures {
    /** Ticks a simulation runs before its frame is kept (legacy-1.3-1.5's {@code WARM_UP_TICKS}). */
    static final int WARM_UP_TICKS = 256;
    /** The seed of each simulation's random source (legacy-1.3-1.5's {@code SEED}). */
    static final long SEED = 0L;

    private AnimatedTextures() {
    }

    /** Whether a dynamic texture ticks during a session: the compass and the clock only. */
    static boolean ticksDuringSession(DynamicTexture texture) {
        return texture instanceof CompassSprite || texture instanceof ClockSprite;
    }

    /**
     * Gives every procedural texture of the game its session frame; game thread.
     *
     * @throws IllegalStateException for a dynamic texture this agent does not know: its frame
     *     cannot be fixed, and it would keep whatever frame its animation had reached
     */
    static void freeze(Minecraft mc) {
        List<?> textures = ((TextureManagerAccessor) mc.textureManager).mas$dynamicTextures();
        for (Object element : textures) {
            DynamicTexture texture = (DynamicTexture) element;
            if (ticksDuringSession(texture)) {
                continue;
            }
            DynamicTexture fresh = freshCopy(texture);
            if (fresh == null) {
                throw new IllegalStateException("unknown dynamic texture " + texture.getClass().getName() + " (atlas "
                        + texture.atlas + ", slot " + texture.sprite + "): its frame cannot be fixed");
            }
            fresh.anaglyph = false;
            Hooks.useTextureRandom(new Random(SEED));
            try {
                for (int i = 0; i < WARM_UP_TICKS; i++) {
                    fresh.tick();
                }
            } finally {
                Hooks.useTextureRandom(null);
            }
            System.arraycopy(fresh.pixels, 0, texture.pixels, 0, Math.min(fresh.pixels.length, texture.pixels.length));
        }
    }

    /**
     * Whether an atlas slot is drawn by code: a dynamic texture the game registered writes it at every
     * tick (water, flowing water, lava, flowing lava, the two fire slots, the portal, the compass, the
     * clock), so the atlas image's own slot is never what the game shows and a change of that code
     * changes the image with the same atlases. Read from the game's own list (each texture's atlas,
     * first slot and square of {@code replicate} slots): a texture this agent does not know counts too.
     */
    static boolean drawnByCode(Minecraft mc, boolean itemAtlas, int sprite) {
        if (sprite < 0 || sprite > 255) {
            return false;
        }
        int wanted = itemAtlas ? 1 : 0;
        List<?> textures = ((TextureManagerAccessor) mc.textureManager).mas$dynamicTextures();
        for (Object element : textures) {
            DynamicTexture texture = (DynamicTexture) element;
            if (texture.atlas != wanted) {
                continue;
            }
            for (int i = 0; i < texture.replicate; i++) {
                for (int j = 0; j < texture.replicate; j++) {
                    if (texture.sprite + i + j * 16 == sprite) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    /** Whether one of the six faces of a block (icon or view) is a terrain slot drawn by code. */
    static boolean blockDrawnByCode(Minecraft mc, Block block, int meta) {
        for (int face = 0; face < 6; face++) {
            if (drawnByCode(mc, false, block.getSprite(face, meta))) {
                return true;
            }
        }
        return false;
    }

    /** A new instance of a procedural texture, as the game makes it; null for one this agent does not know. */
    private static DynamicTexture freshCopy(DynamicTexture texture) {
        if (texture instanceof WaterSprite) {
            return new WaterSprite();
        } else if (texture instanceof WaterSideSprite) {
            return new WaterSideSprite();
        } else if (texture instanceof LavaSprite) {
            return new LavaSprite();
        } else if (texture instanceof LavaSideSprite) {
            return new LavaSideSprite();
        } else if (texture instanceof NetherPortalSprite) {
            return new NetherPortalSprite();
        } else if (texture instanceof FireSprite) {
            return new FireSprite((texture.sprite - Block.FIRE.sprite) / 16);
        }
        return null;
    }
}
