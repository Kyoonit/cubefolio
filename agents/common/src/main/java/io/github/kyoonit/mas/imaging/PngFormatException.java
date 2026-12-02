package io.github.kyoonit.mas.imaging;

/** The bytes are not a PNG that {@link PngWriter} could have produced (or are damaged). */
public final class PngFormatException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public PngFormatException(String message) {
        super(message);
    }
}
