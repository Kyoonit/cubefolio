package io.github.kyoonit.mas.imaging;

/**
 * The black pass and the white pass were not the same scene: some pixel is darker on white than on
 * black by more than 2/255 in a channel. Never hidden by a larger tolerance.
 */
public final class InconsistentPassesException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final int count;
    private final int firstX;
    private final int firstY;

    public InconsistentPassesException(int count, int firstX, int firstY) {
        super(count + " inconsistent pixel(s) between the black and the white pass; first at (" + firstX + "," + firstY + ")");
        this.count = count;
        this.firstX = firstX;
        this.firstY = firstY;
    }

    /** Number of offending pixels, counted in the full (supersampled) input. */
    public int count() {
        return count;
    }

    /** Column of the first offending pixel in reading order, top-down, in input pixels. */
    public int firstX() {
        return firstX;
    }

    /** Row of the first offending pixel in reading order, top-down, in input pixels. */
    public int firstY() {
        return firstY;
    }
}
