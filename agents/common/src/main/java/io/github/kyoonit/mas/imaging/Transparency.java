package io.github.kyoonit.mas.imaging;

/**
 * Exact transparency from two renderings of the same scene, one over opaque black (N) and one over
 * opaque white (B).
 *
 * <p>Per pixel and channel, with values in [0,1]: {@code a_c = 1 - (B_c - N_c)}; the alpha is the mean
 * of the three, clamped. Below 1/255 the pixel is fully transparent. Otherwise the premultiplied colour
 * is {@code min(N_c, alpha)} (N already is colour times alpha). Supersampled input is averaged per
 * s x s block in premultiplied form, which is the alpha-weighted mean of the colours: no dark fringe.
 * Quantisation happens once, at the end, with {@code floor(x + 0.5)}.
 *
 * <p>Additive effects (glow, particles) over an empty background are not exactly representable: they
 * come out as a light, semi-transparent pixel.
 */
public final class Transparency {
    /** A channel where B is below N by more than this many 1/255 steps means the passes differ. */
    private static final int TOLERANCE = 2;

    private Transparency() {
    }

    /**
     * Computes the final image.
     *
     * @param black RGBA bytes of the pass over black, {@code (width*s) x (height*s)} pixels
     * @param white RGBA bytes of the pass over white, same layout (the alpha bytes are ignored)
     * @param width output width in pixels
     * @param height output height in pixels
     * @param supersample 1, 2 or 4: the input is that many times larger on each axis
     * @param flipVertically true when the input rows are bottom-up (OpenGL read-back)
     * @return straight RGBA, rows top-down
     * @throws InconsistentPassesException when the two passes are not the same scene
     */
    public static RgbaImage fromPasses(byte[] black, byte[] white, int width, int height, int supersample,
            boolean flipVertically) {
        long expected = inputBytes(width, height, supersample);
        if (black.length != expected || white.length != expected) {
            throw new IllegalArgumentException("each pass must hold " + expected + " bytes, got "
                    + black.length + " and " + white.length);
        }
        byte[] out = new byte[width * height * 4];
        composeInto(black, white, width, height, supersample, flipVertically, out);
        return RgbaImage.wrap(width, height, out);
    }

    /**
     * The same computation as {@link #fromPasses}, written into {@code out} (at least
     * {@code width * height * 4} bytes, overwritten up to that length). The passes may be longer than
     * needed: only their first {@code (width*s) * (height*s) * 4} bytes are read, so that buffers can
     * be reused from one image to the next.
     *
     * @throws InconsistentPassesException when the two passes are not the same scene
     */
    public static void composeInto(byte[] black, byte[] white, int width, int height, int supersample,
            boolean flipVertically, byte[] out) {
        long expected = inputBytes(width, height, supersample);
        if (black.length < expected || white.length < expected) {
            throw new IllegalArgumentException("each pass must hold at least " + expected + " bytes, got "
                    + black.length + " and " + white.length);
        }
        if (out.length < (long) width * height * 4) {
            throw new IllegalArgumentException("the output must hold at least " + (long) width * height * 4
                    + " bytes, got " + out.length);
        }
        int s = supersample;
        double count = s * s;
        int bad = 0;
        int[] first = {-1, -1};
        double[] sums = new double[4];
        for (int oy = 0; oy < height; oy++) {
            for (int ox = 0; ox < width; ox++) {
                bad += accumulate(black, white, width, height, s, flipVertically, ox, oy, sums, first);
                double alpha = sums[0] / count;
                int alpha8 = (int) Math.floor(alpha * 255.0 + 0.5);
                int p = (oy * width + ox) * 4;
                if (alpha8 > 0) {
                    for (int c = 0; c < 3; c++) {
                        double color = Math.min(1.0, Math.max(0.0, (sums[c + 1] / count) / alpha));
                        out[p + c] = (byte) (int) Math.floor(color * 255.0 + 0.5);
                    }
                    out[p + 3] = (byte) alpha8;
                } else {
                    out[p] = 0;
                    out[p + 1] = 0;
                    out[p + 2] = 0;
                    out[p + 3] = 0;
                }
            }
        }
        if (bad > 0) {
            throw new InconsistentPassesException(bad, first[0], first[1]);
        }
    }

    /**
     * Whether the image {@link #fromPasses} would give has a pixel with alpha above zero on its first
     * or last row or column, computed on those pixels only (a few thousand instead of millions), with
     * the same arithmetic. Inconsistent sub-pixels count as transparent here; the full composition
     * still refuses them.
     */
    public static boolean touchesBorder(byte[] black, byte[] white, int width, int height, int supersample,
            boolean flipVertically) {
        long expected = inputBytes(width, height, supersample);
        if (black.length < expected || white.length < expected) {
            throw new IllegalArgumentException("each pass must hold at least " + expected + " bytes");
        }
        double count = supersample * supersample;
        double[] sums = new double[4];
        int[] first = {-1, -1};
        for (int ox = 0; ox < width; ox++) {
            if (visible(black, white, width, height, supersample, flipVertically, ox, 0, sums, first, count)
                    || visible(black, white, width, height, supersample, flipVertically, ox, height - 1, sums, first,
                            count)) {
                return true;
            }
        }
        for (int oy = 1; oy < height - 1; oy++) {
            if (visible(black, white, width, height, supersample, flipVertically, 0, oy, sums, first, count)
                    || visible(black, white, width, height, supersample, flipVertically, width - 1, oy, sums, first,
                            count)) {
                return true;
            }
        }
        return false;
    }

    /**
     * The content box of the image {@link #fromPasses} would give (pixels with alpha above zero),
     * computed with the same arithmetic without composing it, or null when nothing is visible.
     * Inconsistent sub-pixels count as transparent here, as in {@link #touchesBorder}.
     */
    public static ContentBox contentBox(byte[] black, byte[] white, int width, int height, int supersample,
            boolean flipVertically) {
        long expected = inputBytes(width, height, supersample);
        if (black.length < expected || white.length < expected) {
            throw new IllegalArgumentException("each pass must hold at least " + expected + " bytes");
        }
        double count = supersample * supersample;
        double[] sums = new double[4];
        int[] first = {-1, -1};
        int top = -1;
        for (int oy = 0; oy < height && top < 0; oy++) {
            for (int ox = 0; ox < width; ox++) {
                if (visible(black, white, width, height, supersample, flipVertically, ox, oy, sums, first, count)) {
                    top = oy;
                    break;
                }
            }
        }
        if (top < 0) {
            return null;
        }
        int bottom = top;
        for (int oy = height - 1; oy > top; oy--) {
            if (rowVisible(black, white, width, height, supersample, flipVertically, oy, sums, first, count)) {
                bottom = oy;
                break;
            }
        }
        int left = -1;
        for (int ox = 0; ox < width && left < 0; ox++) {
            for (int oy = top; oy <= bottom; oy++) {
                if (visible(black, white, width, height, supersample, flipVertically, ox, oy, sums, first, count)) {
                    left = ox;
                    break;
                }
            }
        }
        int right = left;
        for (int ox = width - 1; ox > left; ox--) {
            boolean found = false;
            for (int oy = top; oy <= bottom; oy++) {
                if (visible(black, white, width, height, supersample, flipVertically, ox, oy, sums, first, count)) {
                    found = true;
                    break;
                }
            }
            if (found) {
                right = ox;
                break;
            }
        }
        return new ContentBox(left, top, right - left + 1, bottom - top + 1);
    }

    private static boolean rowVisible(byte[] black, byte[] white, int width, int height, int s, boolean flip, int oy,
            double[] sums, int[] first, double count) {
        for (int ox = 0; ox < width; ox++) {
            if (visible(black, white, width, height, s, flip, ox, oy, sums, first, count)) {
                return true;
            }
        }
        return false;
    }

    private static boolean visible(byte[] black, byte[] white, int width, int height, int s, boolean flip, int ox,
            int oy, double[] sums, int[] first, double count) {
        accumulate(black, white, width, height, s, flip, ox, oy, sums, first);
        return (int) Math.floor(sums[0] / count * 255.0 + 0.5) > 0;
    }

    /**
     * Sums over the s x s input block of output pixel (ox, oy): {@code sums[0]} the alphas,
     * {@code sums[1..3]} the premultiplied colours. Returns the number of inconsistent sub-pixels, which
     * add nothing; the first one met (block by block, rows then columns) goes to {@code first} when it
     * is still {@code {-1, -1}}, in input pixels, top-down.
     */
    private static int accumulate(byte[] black, byte[] white, int width, int height, int s, boolean flip, int ox,
            int oy, double[] sums, int[] first) {
        int stride = width * s;
        int inHeight = height * s;
        sums[0] = 0;
        sums[1] = 0;
        sums[2] = 0;
        sums[3] = 0;
        int bad = 0;
        for (int sy = 0; sy < s; sy++) {
            int y = oy * s + sy; // top-down row
            int srcRow = flip ? inHeight - 1 - y : y;
            for (int sx = 0; sx < s; sx++) {
                int x = ox * s + sx;
                int o = (srcRow * stride + x) * 4;
                int diffSum = 0;
                boolean inconsistent = false;
                for (int c = 0; c < 3; c++) {
                    int n = black[o + c] & 255;
                    int b = white[o + c] & 255;
                    if (b < n - TOLERANCE) {
                        inconsistent = true;
                    }
                    diffSum += b - n;
                }
                if (inconsistent) {
                    if (first[0] < 0) {
                        first[0] = x;
                        first[1] = y;
                    }
                    bad++;
                    continue;
                }
                // alpha = 1 - mean(B - N)/255, clamped; below 1/255 <=> diffSum > 3 * 254.
                if (diffSum > 3 * 254) {
                    continue;
                }
                double alpha = Math.min(1.0, 1.0 - diffSum / 765.0);
                sums[0] += alpha;
                for (int c = 0; c < 3; c++) {
                    sums[c + 1] += Math.min((black[o + c] & 255) / 255.0, alpha);
                }
            }
        }
        return bad;
    }

    private static long inputBytes(int width, int height, int supersample) {
        if (supersample != 1 && supersample != 2 && supersample != 4) {
            throw new IllegalArgumentException("supersample must be 1, 2 or 4: " + supersample);
        }
        if (width < 1 || height < 1) {
            throw new IllegalArgumentException("image size must be positive: " + width + "x" + height);
        }
        long expected = (long) width * supersample * height * supersample * 4;
        if (expected > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("input too large: " + (long) width * supersample + "x"
                    + (long) height * supersample);
        }
        return expected;
    }
}
