package io.github.kyoonit.mas.imaging;

import java.io.ByteArrayOutputStream;
import java.util.zip.CRC32;
import java.util.zip.Deflater;

/**
 * Writes RGBA 8-bit, non-interlaced PNG files with IHDR, one IDAT and IEND only. Each row uses the
 * filter (0 to 4) with the smallest sum of absolute signed differences, the lowest type on a tie; the
 * zlib stream is made at a fixed level. The same pixels give the same bytes on the same JVM.
 */
public final class PngWriter {
    private static final byte[] SIGNATURE = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
    private static final int COMPRESSION_LEVEL = 9;
    private static final int BPP = 4;

    private PngWriter() {
    }

    public static byte[] write(RgbaImage image) {
        int w = image.width();
        int h = image.height();
        byte[] raw = image.rawBytes();
        int stride = w * BPP;
        byte[] filtered = new byte[h * (stride + 1)];
        byte[][] candidates = new byte[5][stride];
        for (int y = 0; y < h; y++) {
            int row = y * stride;
            int prevRow = (y - 1) * stride;
            int best = 0;
            long bestSum = Long.MAX_VALUE;
            for (int type = 0; type < 5; type++) {
                long sum = 0;
                for (int i = 0; i < stride; i++) {
                    int x = raw[row + i] & 255;
                    int a = i >= BPP ? raw[row + i - BPP] & 255 : 0;
                    int b = y > 0 ? raw[prevRow + i] & 255 : 0;
                    int c = (y > 0 && i >= BPP) ? raw[prevRow + i - BPP] & 255 : 0;
                    byte v = (byte) (x - predict(type, a, b, c));
                    candidates[type][i] = v;
                    sum += Math.abs((int) v);
                }
                if (sum < bestSum) {
                    bestSum = sum;
                    best = type;
                }
            }
            int o = y * (stride + 1);
            filtered[o] = (byte) best;
            System.arraycopy(candidates[best], 0, filtered, o + 1, stride);
        }

        Deflater deflater = new Deflater(COMPRESSION_LEVEL);
        ByteArrayOutputStream compressed = new ByteArrayOutputStream();
        try {
            deflater.setInput(filtered);
            deflater.finish();
            byte[] buffer = new byte[8192];
            while (!deflater.finished()) {
                int n = deflater.deflate(buffer);
                compressed.write(buffer, 0, n);
            }
        } finally {
            deflater.end();
        }

        ByteArrayOutputStream out = new ByteArrayOutputStream(compressed.size() + 64);
        out.write(SIGNATURE, 0, SIGNATURE.length);
        byte[] ihdr = new byte[13];
        putInt(ihdr, 0, w);
        putInt(ihdr, 4, h);
        ihdr[8] = 8; // bit depth
        ihdr[9] = 6; // colour type: RGBA
        // compression, filter method, interlace: 0
        chunk(out, "IHDR", ihdr);
        chunk(out, "IDAT", compressed.toByteArray());
        chunk(out, "IEND", new byte[0]);
        return out.toByteArray();
    }

    static int predict(int type, int a, int b, int c) {
        switch (type) {
            case 0:
                return 0;
            case 1:
                return a;
            case 2:
                return b;
            case 3:
                return (a + b) / 2;
            default:
                int p = a + b - c;
                int pa = Math.abs(p - a);
                int pb = Math.abs(p - b);
                int pc = Math.abs(p - c);
                return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        }
    }

    private static void chunk(ByteArrayOutputStream out, String type, byte[] data) {
        byte[] head = new byte[8];
        putInt(head, 0, data.length);
        for (int i = 0; i < 4; i++) {
            head[4 + i] = (byte) type.charAt(i);
        }
        out.write(head, 0, 8);
        out.write(data, 0, data.length);
        CRC32 crc = new CRC32();
        crc.update(head, 4, 4);
        crc.update(data, 0, data.length);
        byte[] tail = new byte[4];
        putInt(tail, 0, (int) crc.getValue());
        out.write(tail, 0, 4);
    }

    private static void putInt(byte[] target, int offset, int value) {
        target[offset] = (byte) (value >>> 24);
        target[offset + 1] = (byte) (value >>> 16);
        target[offset + 2] = (byte) (value >>> 8);
        target[offset + 3] = (byte) value;
    }
}
