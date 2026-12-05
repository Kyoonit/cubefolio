package io.github.kyoonit.mas.adapter.legacy15;

import io.github.kyoonit.mas.adapter.legacy15.mixin.TextureManagerAccessor;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import javax.imageio.ImageIO;
import net.minecraft.block.Block;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.texture.ClockSprite;
import net.minecraft.client.render.texture.CompassSprite;
import net.minecraft.client.render.texture.DynamicTexture;
import net.minecraft.client.render.texture.FireSprite;
import net.minecraft.client.render.texture.LavaSideSprite;
import net.minecraft.client.render.texture.LavaSprite;
import net.minecraft.client.render.texture.NetherPortalSprite;
import net.minecraft.client.render.texture.TextureManager;
import net.minecraft.client.render.texture.WaterSideSprite;
import net.minecraft.client.render.texture.WaterSprite;
import net.minecraft.item.ItemStack;
import org.lwjgl.BufferUtils;
import org.lwjgl.opengl.GL11;

/**
 * The fixed atlases of Minecraft 1.3 and 1.4 (shared folder {@code src/dyn14}): every block sprite is
 * a 16 px cell of {@code /terrain.png}, every item sprite a cell of {@code /gui/items.png}, named by
 * its index (there are no sprite names before 1.5). The animated cells are drawn by code, frame by
 * frame, into the atlas ({@code DynamicTexture}, uploaded by {@code TextureManager.tick} on every client
 * tick): water, flowing water, lava, flowing lava, the two fire cells and the portal are small
 * simulations fed by {@code Math.random()}; the compass draws its needle towards the world's spawn
 * and the clock turns its dial with the time of day.
 *
 * <p>During a studio session they are fixed on one frame, the same in every session (D-115, as the
 * 1.5 agent freezes frame 0 of its stitched animations): when the studio world is ready, each
 * simulation is run by the game's own class from its initial state for {@link #WARM_UP_TICKS} ticks
 * with a random source seeded with {@link #SEED} (a fresh instance: the registered one is mid-run),
 * the compass draws its needle at half a turn (angle π, the picture of 1.5's frame 16 and of the
 * compass at rest of 1.9 and later) and the clock its dial at noon (angle 0, 1.5's frame 0); each is
 * uploaded as {@code TextureManager.tick} uploads it ({@link #upload}) and the atlas ticks stop for
 * the rest of the session. The textures without that fixed frame (the atlas's own cells,
 * "FIRE TEX! WAIT" for fire) are never what a player sees: not a choice (I-1).
 */
public final class Atlases {
    static final String BLOCKS = "/terrain.png";
    static final String ITEMS = "/gui/items.png";
    /**
     * Ticks a simulation runs before its frame is kept: enough for the water and fire to fill their
     * cells, and a multiple of the portal's 32 frames, which then shows its frame 0 (as in 1.5).
     */
    static final int WARM_UP_TICKS = 256;
    static final long SEED = 0L;

    /** Whether the atlas ticks are stopped (a session's frame is fixed). Game thread. */
    private static boolean frozen;
    /** Whether a fixed frame is being drawn: the redirected calls then answer the fixed values. */
    private static boolean fixing;
    private static Random random;
    /** The RGBA pixels of each cell a dynamic texture covers, as fixed; key = atlas * 256 + index. */
    private static final Map<Integer, byte[]> FIXED_CELLS = new HashMap<Integer, byte[]>();
    /** The ARGB pixels of the atlases' images, read once from the selected texture pack. */
    private static final Map<String, int[]> IMAGES = new HashMap<String, int[]>();
    private static final Map<String, Integer> WIDTHS = new HashMap<String, Integer>();

    private Atlases() {
    }

    // ---- mixin entry points --------------------------------------------------------------------

    /** Whether {@code TextureManager.tick} is skipped: the session's frame is fixed. */
    public static boolean frozen() {
        return frozen;
    }

    /** {@code Math.random()} of the simulations: seeded while a fixed frame is drawn. */
    public static double random() {
        return fixing ? random.nextDouble() : Math.random();
    }

    /** The compass needle's sine and cosine: angle π while a fixed frame is drawn. */
    public static double compassSin(double angle) {
        return Math.sin(fixing ? Math.PI : angle);
    }

    public static double compassCos(double angle) {
        return Math.cos(fixing ? Math.PI : angle);
    }

    /** The clock dial's sine and cosine: angle 0 (noon) while a fixed frame is drawn. */
    public static double clockSin(double angle) {
        return Math.sin(fixing ? 0.0 : angle);
    }

    public static double clockCos(double angle) {
        return Math.cos(fixing ? 0.0 : angle);
    }

    /** {@code TextureManager.reload} uploaded the atlases' images again: fix the frame again. */
    public static void reloaded(TextureManager textureManager) {
        IMAGES.clear();
        WIDTHS.clear();
        if (frozen) {
            fix(textureManager);
        }
    }

    // ---- the fixed frame -----------------------------------------------------------------------

    /**
     * Draws and uploads the fixed frame of every dynamic texture, then stops the atlas ticks. Game
     * thread (OpenGL), once the studio world is open (the compass and the clock read it).
     */
    static void fix(TextureManager textureManager) {
        List<?> textures = ((TextureManagerAccessor) textureManager).mas$dynamicTextures();
        FIXED_CELLS.clear();
        for (Object registered : textures) {
            DynamicTexture shown = fixedFrame((DynamicTexture) registered);
            upload(textureManager, shown);
            for (int i = 0; i < shown.replicate; i++) {
                for (int j = 0; j < shown.replicate; j++) {
                    FIXED_CELLS.put(Integer.valueOf(shown.atlas * 256 + shown.sprite + i + j * 16),
                            shown.pixels.clone());
                }
            }
        }
        frozen = true;
    }

    /**
     * Uploads a texture's pixels into its cells as {@code TextureManager.tick} does (1.3 inline, 1.4 in
     * {@code bind(DynamicTexture, int)}, the same calls): the texture binds its atlas, then one
     * {@code glTexSubImage2D} per replicated cell.
     */
    private static void upload(TextureManager textureManager, DynamicTexture texture) {
        ByteBuffer pixels = BufferUtils.createByteBuffer(texture.pixels.length);
        pixels.put(texture.pixels);
        pixels.flip();
        texture.bind(textureManager);
        for (int i = 0; i < texture.replicate; i++) {
            for (int j = 0; j < texture.replicate; j++) {
                GL11.glTexSubImage2D(GL11.GL_TEXTURE_2D, 0, texture.sprite % 16 * 16 + i * 16,
                        texture.sprite / 16 * 16 + j * 16, 16, 16, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, pixels);
            }
        }
    }

    private static DynamicTexture fixedFrame(DynamicTexture registered) {
        DynamicTexture texture;
        int ticks = WARM_UP_TICKS;
        if (registered instanceof CompassSprite || registered instanceof ClockSprite) {
            // Drawn from the world's state, which the fixed angle replaces: one tick.
            texture = registered;
            ticks = 1;
        } else if (registered instanceof WaterSprite) {
            texture = new WaterSprite();
        } else if (registered instanceof WaterSideSprite) {
            texture = new WaterSideSprite();
        } else if (registered instanceof LavaSprite) {
            texture = new LavaSprite();
        } else if (registered instanceof LavaSideSprite) {
            texture = new LavaSideSprite();
        } else if (registered instanceof NetherPortalSprite) {
            texture = new NetherPortalSprite();
        } else if (registered instanceof FireSprite) {
            texture = new FireSprite((registered.sprite - Block.FIRE.sprite) / 16);
        } else {
            throw new IllegalStateException("unknown dynamic texture " + registered.getClass().getName()
                    + " (cell " + registered.sprite + "): its frame cannot be fixed");
        }
        texture.anaglyph = false;
        fixing = true;
        random = new Random(SEED);
        try {
            for (int i = 0; i < ticks; i++) {
                texture.tick();
            }
        } finally {
            fixing = false;
            random = null;
        }
        return texture;
    }

    // ---- cells ---------------------------------------------------------------------------------

    /** The atlas an item's flat icon is drawn from ({@code ItemRenderer.renderGuiItem}). */
    static String iconAtlas(ItemStack stack) {
        return stack.getItem().id < 256 ? BLOCKS : ITEMS;
    }

    /** The name of a cell: its atlas and index, the game's own address of a sprite before 1.5. */
    static String cell(String atlas, int index) {
        return index < 0 ? null : atlas + "#" + index;
    }

    /**
     * Whether a cell is drawn by code: a {@code DynamicTexture} registered with the texture manager
     * writes it at every client tick (water, flowing water, lava, flowing lava, the two fire cells, the
     * portal, the compass, the clock), so the atlas image's own cell is never what the game shows and
     * a change of that code changes the image with the same atlases. Read from the game's own list
     * (each texture's atlas, first cell and square of {@code replicate} cells): a texture this agent
     * does not know counts too.
     */
    static boolean dynamicCell(String atlas, int index) {
        if (index < 0 || index > 255) {
            return false;
        }
        int wanted = ITEMS.equals(atlas) ? 1 : 0;
        List<?> textures = ((TextureManagerAccessor) Minecraft.getInstance().textureManager).mas$dynamicTextures();
        for (Object registered : textures) {
            DynamicTexture texture = (DynamicTexture) registered;
            if (texture.atlas != wanted) {
                continue;
            }
            for (int i = 0; i < texture.replicate; i++) {
                for (int j = 0; j < texture.replicate; j++) {
                    if (texture.sprite + i + j * 16 == index) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    /**
     * Whether an icon shows a cell drawn by code: a flat icon its own cell, a three-dimensional block
     * icon one of its six faces (as {@code BlockRenderer.renderAsItem} draws them, with the stack's
     * metadata).
     */
    static boolean dynamicIcon(ItemStack stack, Block block, boolean block3d) {
        return block3d ? dynamicBlock(block, stack.getMetadata()) : dynamicCell(iconAtlas(stack), stack.getSprite());
    }

    /** Whether one of the six faces of a block's icon or view is a cell drawn by code. */
    static boolean dynamicBlock(Block block, int meta) {
        for (int face = 0; face < 6; face++) {
            if (dynamicCell(BLOCKS, block.getSprite(face, meta))) {
                return true;
            }
        }
        return false;
    }

    /**
     * Whether every pixel of a cell passes the slots' alpha test in the frame a studio session shows
     * (the fixed frame of a dynamic texture, lava; else the atlas's image from the selected texture
     * pack): its icon then fills the slot opaque, blending being off in the slots
     * ({@link LegacyRenderBackend#drawnOpaqueInSlot}).
     */
    static boolean opaqueCell(String atlas, int index) {
        if (index < 0 || index > 255) {
            return false;
        }
        byte[] fixed = FIXED_CELLS.get(Integer.valueOf((ITEMS.equals(atlas) ? 256 : 0) + index));
        if (fixed != null) {
            for (int i = 3; i < fixed.length; i += 4) {
                if (!LegacyRenderBackend.drawnOpaqueInSlot(fixed[i] & 0xFF)) {
                    return false;
                }
            }
            return true;
        }
        int[] image = image(atlas);
        if (image == null) {
            return false;
        }
        int width = WIDTHS.get(atlas).intValue();
        int cell = width / 16;
        int x0 = (index % 16) * cell;
        int y0 = (index / 16) * cell;
        for (int y = 0; y < cell; y++) {
            for (int x = 0; x < cell; x++) {
                if (!LegacyRenderBackend.drawnOpaqueInSlot(image[(y0 + y) * width + x0 + x] >>> 24)) {
                    return false;
                }
            }
        }
        return true;
    }

    private static int[] image(String atlas) {
        int[] pixels = IMAGES.get(atlas);
        if (pixels != null) {
            return pixels;
        }
        try {
            InputStream in = Minecraft.getInstance().texturePacks.getSelectedPack().getResource(atlas);
            if (in == null) {
                return null;
            }
            BufferedImage read;
            try {
                read = ImageIO.read(in);
            } finally {
                in.close();
            }
            if (read == null || read.getWidth() != read.getHeight() || read.getWidth() % 16 != 0) {
                return null;
            }
            pixels = read.getRGB(0, 0, read.getWidth(), read.getHeight(), null, 0, read.getWidth());
            IMAGES.put(atlas, pixels);
            WIDTHS.put(atlas, Integer.valueOf(read.getWidth()));
            return pixels;
        } catch (IOException e) {
            return null;
        }
    }
}
