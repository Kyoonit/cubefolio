package io.github.kyoonit.mas.imaging;

import java.util.zip.CRC32;
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/**
 * Reads the PNG files {@link PngWriter} produces: RGBA, 8 bits, non-interlaced, any of the five
 * filter types, any number of IDAT chunks. Anything else is refused with {@link PngFormatException}.
 */
public final class PngReader {
    private static final byte[] SIGNATURE = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
    private static final int BPP = 4;

    private PngReader() {
    }

    public static RgbaImage read(byte[] png) {
        if (png.length < 8) {
            throw new PngFormatException("not a PNG: too short");
        }
        for (int i = 0; i < 8; i++) {
            if (png[i] != SIGNATURE[i]) {
                throw new PngFormatException("not a PNG: bad signature");
            }
        }
        int pos = 8;
        int width = 0;
        int height = 0;
        boolean seenHeader = false;
        boolean seenEnd = false;
        byte[] idat = new byte[0];
        int idatLength = 0;
        while (pos < png.length && !seenEnd) {
            if (png.length - pos < 12) {
                throw new PngFormatException("truncated chunk header at " + pos);
            }
            long length = getInt(png, pos) & 0xFFFFFFFFL;
            if (length > png.length - pos - 12) {
                throw new PngFormatException("truncated chunk at " + pos);
            }
            int len = (int) length;
            String type = new String(new char[] {(char) (png[pos + 4] & 255), (char) (png[pos + 5] & 255),
                (char) (png[pos + 6] & 255), (char) (png[pos + 7] & 255)});
            CRC32 crc = new CRC32();
            crc.update(png, pos + 4, 4 + len);
            if ((int) crc.getValue() != getInt(png, pos + 8 + len)) {
                throw new PngFormatException("bad CRC in chunk " + type);
            }
            int data = pos + 8;
            if ("IHDR".equals(type)) {
                if (seenHeader || len != 13) {
                    throw new PngFormatException("bad IHDR");
                }
                width = getInt(png, data);
                height = getInt(png, data + 4);
                if (width < 1 || height < 1) {
                    throw new PngFormatException("bad image size");
                }
                if (png[data + 8] != 8 || png[data + 9] != 6) {
                    throw new PngFormatException("only 8-bit RGBA is supported (depth " + png[data + 8]
                            + ", colour type " + png[data + 9] + ")");
                }
                if (png[data + 10] != 0 || png[data + 11] != 0) {
                    throw new PngFormatException("unknown compression or filter method");
                }
                if (png[data + 12] != 0) {
                    throw new PngFormatException("interlaced PNG is not supported");
                }
                seenHeader = true;
            } else if ("IDAT".equals(type)) {
                if (!seenHeader) {
                    throw new PngFormatException("IDAT before IHDR");
                }
                if (idatLength + len > idat.length) {
                    byte[] bigger = new byte[Math.max(idat.length * 2, idatLength + len)];
                    System.arraycopy(idat, 0, bigger, 0, idatLength);
                    idat = bigger;
                }
                System.arraycopy(png, data, idat, idatLength, len);
                idatLength += len;
            } else if ("IEND".equals(type)) {
                seenEnd = true;
            } else if ((png[pos + 4] & 0x20) == 0) {
                throw new PngFormatException("unsupported critical chunk " + type);
            }
            pos += 12 + len;
        }
        if (!seenHeader || !seenEnd) {
            throw new PngFormatException("missing IHDR or IEND");
        }
        if (pos != png.length) {
            throw new PngFormatException("data after IEND");
        }
        long stride = (long) width * BPP;
        long expected = (stride + 1) * height;
        if (expected > Integer.MAX_VALUE || stride * height > Integer.MAX_VALUE) {
            throw new PngFormatException("image too large: " + width + "x" + height);
        }
        byte[] filtered = new byte[(int) expected];
        Inflater inflater = new Inflater();
        try {
            inflater.setInput(idat, 0, idatLength);
            int got = 0;
            while (got < filtered.length) {
                int n = inflater.inflate(filtered, got, filtered.length - got);
                if (n == 0 && (inflater.finished() || inflater.needsInput() || inflater.needsDictionary())) {
                    break;
                }
                got += n;
            }
            if (got != filtered.length) {
                throw new PngFormatException("pixel data too short: " + got + " of " + filtered.length + " bytes");
            }
            byte[] extra = new byte[1];
            if (!inflater.finished() && inflater.inflate(extra) != 0) {
                throw new PngFormatException("pixel data too long");
            }
        } catch (DataFormatException e) {
            throw new PngFormatException("bad zlib data: " + e.getMessage());
        } finally {
            inflater.end();
        }
        return new RgbaImage(width, height, unfilter(filtered, width, height));
    }

    private static byte[] unfilter(byte[] filtered, int width, int height) {
        int stride = width * BPP;
        byte[] out = new byte[stride * height];
        for (int y = 0; y < height; y++) {
            int type = filtered[y * (stride + 1)] & 255;
            if (type > 4) {
                throw new PngFormatException("unknown filter type " + type + " in row " + y);
            }
            int src = y * (stride + 1) + 1;
            int row = y * stride;
            int prev = row - stride;
            for (int i = 0; i < stride; i++) {
                int a = i >= BPP ? out[row + i - BPP] & 255 : 0;
                int b = y > 0 ? out[prev + i] & 255 : 0;
                int c = (y > 0 && i >= BPP) ? out[prev + i - BPP] & 255 : 0;
                out[row + i] = (byte) ((filtered[src + i] & 255) + PngWriter.predict(type, a, b, c));
            }
        }
        return out;
    }

    private static int getInt(byte[] data, int offset) {
        return ((data[offset] & 255) << 24) | ((data[offset + 1] & 255) << 16)
                | ((data[offset + 2] & 255) << 8) | (data[offset + 3] & 255);
    }
}
