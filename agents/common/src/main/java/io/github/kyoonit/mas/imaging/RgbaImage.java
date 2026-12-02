package io.github.kyoonit.mas.imaging;

import java.util.Arrays;

/** An immutable image: straight (non-premultiplied) RGBA, 8 bits per channel, rows top-down. */
public final class RgbaImage {
    private final int width;
    private final int height;
    private final byte[] rgba;

    /** Copies {@code rgba}, which must hold exactly {@code width * height * 4} bytes. */
    public RgbaImage(int width, int height, byte[] rgba) {
        if (width < 1 || height < 1) {
            throw new IllegalArgumentException("image size must be positive: " + width + "x" + height);
        }
        long expected = (long) width * height * 4;
        if (expected > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("image too large: " + width + "x" + height);
        }
        if (rgba.length != expected) {
            throw new IllegalArgumentException("expected " + expected + " bytes, got " + rgba.length);
        }
        this.width = width;
        this.height = height;
        this.rgba = rgba.clone();
    }

    /** Takes {@code rgba} without a copy, already checked by the caller; for buffers this package owns. */
    private RgbaImage(int width, int height, byte[] rgba, boolean owned) {
        this.width = width;
        this.height = height;
        this.rgba = rgba;
    }

    /**
     * An image over the first {@code width * height * 4} bytes of {@code rgba}, without a copy. The
     * caller keeps the array unchanged while the image is in use (package use: reused buffers).
     */
    static RgbaImage wrap(int width, int height, byte[] rgba) {
        if (width < 1 || height < 1 || (long) width * height * 4 > rgba.length) {
            throw new IllegalArgumentException("cannot wrap " + rgba.length + " bytes as " + width + "x" + height);
        }
        if (rgba.length == width * height * 4) {
            return new RgbaImage(width, height, rgba, true);
        }
        // A longer buffer: the image methods index from 0 and rawBytes() must have the exact length.
        byte[] exact = new byte[width * height * 4];
        System.arraycopy(rgba, 0, exact, 0, exact.length);
        return new RgbaImage(width, height, exact, true);
    }

    public int width() {
        return width;
    }

    public int height() {
        return height;
    }

    /** A copy of the RGBA bytes, row-major, top row first. */
    public byte[] toRgba() {
        return rgba.clone();
    }

    /** {red, green, blue, alpha}, each 0 to 255, of the pixel at column x, row y (top-down). */
    public int[] pixel(int x, int y) {
        if (x < 0 || y < 0 || x >= width || y >= height) {
            throw new IndexOutOfBoundsException("pixel (" + x + "," + y + ") outside " + width + "x" + height);
        }
        int o = (y * width + x) * 4;
        return new int[] {rgba[o] & 255, rgba[o + 1] & 255, rgba[o + 2] & 255, rgba[o + 3] & 255};
    }

    /** Alpha (0 to 255) of the pixel at column x, row y, without copying; package use. */
    int alpha(int x, int y) {
        return rgba[(y * width + x) * 4 + 3] & 255;
    }

    /** The bytes without a copy; callers in this package must not modify them. */
    byte[] rawBytes() {
        return rgba;
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof RgbaImage)) {
            return false;
        }
        RgbaImage o = (RgbaImage) other;
        return width == o.width && height == o.height && Arrays.equals(rgba, o.rgba);
    }

    @Override
    public int hashCode() {
        return 31 * (31 * width + height) + Arrays.hashCode(rgba);
    }

    @Override
    public String toString() {
        return "RgbaImage[" + width + "x" + height + "]";
    }
}
