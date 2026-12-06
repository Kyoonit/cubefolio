package io.github.kyoonit.mas.adapter.legacy17;

import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.Map;
import net.minecraft.client.Minecraft;
import net.minecraft.client.resource.Identifier;
import net.minecraft.client.render.texture.Sprite;
import net.minecraft.client.render.texture.TextureAtlas;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * Tells whether a flat icon's sprite is drawn opaque in a slot: every pixel of its region in the atlas,
 * as the game uploaded it (frame 0: animations are frozen in a studio session), has alpha 255, the
 * icon being blended over the slot ({@link LegacyRenderBackend#drawnOpaqueInSlot}). Such an icon fills
 * its slot without a transparent pixel (lava's): right, not a lost transparency; the enumerator gives
 * it the hint {@code opaqueSprite} (wave U5). 1.7.10 frees the pixels of a still sprite once stitched,
 * so the atlas texture itself is read back, once per atlas and enumeration, on the render thread
 * (where every enumeration runs). A sprite that is not square, or not an atlas sprite, is never called
 * opaque.
 */
final class OpaqueSprites {
    /** Atlas pixels (RGBA) and width, by atlas type (0 blocks, 1 items), for the current enumeration. */
    private static final Map<Integer, Atlas> ATLASES = new HashMap<Integer, Atlas>();

    private OpaqueSprites() {
    }

    /** Forgets the atlases read: called at the start of every enumeration. */
    static void reset() {
        ATLASES.clear();
    }

    static boolean opaque(Sprite sprite, int atlasType) {
        if (!(sprite instanceof TextureAtlasSprite) || (atlasType != 0 && atlasType != 1)) {
            return false;
        }
        TextureAtlasSprite atlasSprite = (TextureAtlasSprite) sprite;
        int width = atlasSprite.getWidth();
        int height = atlasSprite.getHeight();
        if (width <= 0 || width != height) {
            return false;
        }
        Atlas atlas = ATLASES.get(Integer.valueOf(atlasType));
        if (atlas == null) {
            atlas = Atlas.read(atlasType == 0 ? TextureAtlas.BLOCKS_LOCATION : TextureAtlas.ITEMS_LOCATION);
            ATLASES.put(Integer.valueOf(atlasType), atlas);
        }
        int x0 = atlasSprite.getX();
        int y0 = atlasSprite.getY();
        if (x0 < 0 || y0 < 0 || x0 + width > atlas.width || y0 + height > atlas.height) {
            return false;
        }
        for (int y = y0; y < y0 + height; y++) {
            for (int x = x0; x < x0 + width; x++) {
                if (!LegacyRenderBackend.drawnOpaqueInSlot(atlas.pixels.get((y * atlas.width + x) * 4 + 3) & 0xFF)) {
                    return false;
                }
            }
        }
        return true;
    }

    private static final class Atlas {
        final ByteBuffer pixels;
        final int width;
        final int height;

        private Atlas(ByteBuffer pixels, int width, int height) {
            this.pixels = pixels;
            this.width = width;
            this.height = height;
        }

        static Atlas read(Identifier location) {
            int previous = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
            try {
                Minecraft.getInstance().getTextureManager().bind(location);
                int width = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_WIDTH);
                int height = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_HEIGHT);
                ByteBuffer pixels = BufferUtils.createByteBuffer(width * height * 4);
                GL11.glPixelStorei(GL11.GL_PACK_ALIGNMENT, 4);
                GL11.glGetTexImage(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
                return new Atlas(pixels, width, height);
            } finally {
                GL11.glBindTexture(GL11.GL_TEXTURE_2D, previous);
            }
        }
    }
}
