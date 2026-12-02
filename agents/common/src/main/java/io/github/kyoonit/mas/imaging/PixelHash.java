package io.github.kyoonit.mas.imaging;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** The identity of an image's pixels, independent of how the PNG file was compressed. */
public final class PixelHash {
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private PixelHash() {
    }

    /**
     * {@code "sha256:"} followed by the lowercase hexadecimal SHA-256 of: the width as a 4-byte
     * big-endian unsigned integer, the height as a 4-byte big-endian unsigned integer, then the RGBA
     * bytes (straight alpha), row-major, top row first.
     */
    public static String of(RgbaImage image) {
        MessageDigest sha;
        try {
            sha = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required by the Java platform", e);
        }
        int w = image.width();
        int h = image.height();
        sha.update(new byte[] {(byte) (w >>> 24), (byte) (w >>> 16), (byte) (w >>> 8), (byte) w,
            (byte) (h >>> 24), (byte) (h >>> 16), (byte) (h >>> 8), (byte) h});
        sha.update(image.rawBytes());
        byte[] digest = sha.digest();
        StringBuilder sb = new StringBuilder("sha256:");
        for (byte b : digest) {
            sb.append(HEX[(b >> 4) & 15]).append(HEX[b & 15]);
        }
        return sb.toString();
    }
}
