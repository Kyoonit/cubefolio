package io.github.kyoonit.mas.imaging;

/** The bounding rectangle of the pixels whose alpha is above zero. */
public final class ContentBox {
    private final int x;
    private final int y;
    private final int width;
    private final int height;

    public ContentBox(int x, int y, int width, int height) {
        this.x = x;
        this.y = y;
        this.width = width;
        this.height = height;
    }

    /** Left column of the box. */
    public int x() {
        return x;
    }

    /** Top row of the box. */
    public int y() {
        return y;
    }

    public int width() {
        return width;
    }

    public int height() {
        return height;
    }

    /** The content box of {@code image}, or {@code null} when every pixel is fully transparent. */
    public static ContentBox of(RgbaImage image) {
        int minX = image.width();
        int minY = image.height();
        int maxX = -1;
        int maxY = -1;
        for (int y = 0; y < image.height(); y++) {
            for (int x = 0; x < image.width(); x++) {
                if (image.alpha(x, y) > 0) {
                    minX = Math.min(minX, x);
                    maxX = Math.max(maxX, x);
                    minY = Math.min(minY, y);
                    maxY = Math.max(maxY, y);
                }
            }
        }
        if (maxX < 0) {
            return null;
        }
        return new ContentBox(minX, minY, maxX - minX + 1, maxY - minY + 1);
    }

    /** True when a non-transparent pixel lies on the first or last row or column. */
    public static boolean touchesBorder(RgbaImage image) {
        int w = image.width();
        int h = image.height();
        for (int x = 0; x < w; x++) {
            if (image.alpha(x, 0) > 0 || image.alpha(x, h - 1) > 0) {
                return true;
            }
        }
        for (int y = 0; y < h; y++) {
            if (image.alpha(0, y) > 0 || image.alpha(w - 1, y) > 0) {
                return true;
            }
        }
        return false;
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof ContentBox)) {
            return false;
        }
        ContentBox o = (ContentBox) other;
        return x == o.x && y == o.y && width == o.width && height == o.height;
    }

    @Override
    public int hashCode() {
        return ((x * 31 + y) * 31 + width) * 31 + height;
    }

    @Override
    public String toString() {
        return "ContentBox[" + x + "," + y + " " + width + "x" + height + "]";
    }
}
