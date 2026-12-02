package io.github.kyoonit.mas.imaging;

/**
 * Share of the content covered by the game's missing-texture checkerboard (black and magenta
 * {@code #F800F8}). Same definition as {@code missingTextureRatio} of packages/core/src/imaging
 * (plan of wave 03, 2.7), so that the agent's warning and the engine's check agree.
 */
public final class MissingTexture {
    /** Above this ratio the agent warns {@code missing_texture} (MISSING_TEXTURE_LIMIT of the contracts). */
    public static final double LIMIT = 0.05;

    private MissingTexture() {
    }

    /**
     * A pixel is magenta when alpha ≥ 128, G ≤ 16, |R − B| ≤ 16 and R ≥ 60 (the checkerboard's magenta,
     * even darkened by the lighting), and black when alpha ≥ 128 and R, G, B ≤ 16. The checkerboard is
     * half magenta, half black, so the ratio is {@code min(1, 2 × min(magenta, black) / pixels with
     * alpha > 0)}: a real magenta texture (bubble coral, magenta wool) has no black half and does not
     * count (D-41). 0 when no pixel has content.
     */
    public static double ratio(RgbaImage image) {
        byte[] rgba = image.rawBytes();
        long content = 0;
        long magenta = 0;
        long black = 0;
        for (int o = 0; o < rgba.length; o += 4) {
            int a = rgba[o + 3] & 255;
            if (a == 0) {
                continue;
            }
            content++;
            int r = rgba[o] & 255;
            int g = rgba[o + 1] & 255;
            int b = rgba[o + 2] & 255;
            if (a >= 128 && g <= 16) {
                if (r >= 60 && Math.abs(r - b) <= 16) {
                    magenta++;
                } else if (r <= 16 && b <= 16) {
                    black++;
                }
            }
        }
        return content == 0 ? 0.0 : Math.min(1.0, 2.0 * Math.min(magenta, black) / content);
    }
}
