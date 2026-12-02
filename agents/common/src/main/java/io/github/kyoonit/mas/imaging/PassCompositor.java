package io.github.kyoonit.mas.imaging;

/**
 * {@link Transparency#composeInto} with an output buffer kept from one image to the next, so that a
 * long session allocates no image per render (stable memory). One instance per thread.
 */
public final class PassCompositor {
    private byte[] out = new byte[0];

    /**
     * Composes a square image of {@code size} pixels from passes of {@code size × supersample} pixels,
     * rows top-down. The image shares this compositor's buffer: it is valid until the next call.
     *
     * @throws InconsistentPassesException when the two passes are not the same scene
     */
    public RgbaImage compose(byte[] black, byte[] white, int size, int supersample) {
        int needed = size * size * 4;
        if (out.length != needed) {
            out = new byte[needed];
        }
        Transparency.composeInto(black, white, size, size, supersample, false, out);
        return RgbaImage.wrap(size, size, out);
    }
}
