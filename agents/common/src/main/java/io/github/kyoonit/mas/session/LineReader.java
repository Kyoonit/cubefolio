package io.github.kyoonit.mas.session;

import io.github.kyoonit.mas.protocol.Protocol;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.Charset;

/**
 * Reads UTF-8 lines ending in a line feed, never holding more than {@link Protocol#MAX_LINE_BYTES}
 * bytes of one line: a longer line is skipped to its end and reported as {@link #TOO_LONG}.
 */
final class LineReader {
    /** Returned instead of a line longer than the protocol allows. Compare by identity. */
    static final String TOO_LONG = new String("<line too long>");

    private static final Charset UTF_8 = Charset.forName("UTF-8");
    private static final int BUFFER_SIZE = 8192;

    private final InputStream in;
    private final byte[] buffer = new byte[BUFFER_SIZE];
    private int position;
    private int limit;

    LineReader(InputStream in) {
        this.in = in;
    }

    /** The next line without its line feed, {@link #TOO_LONG}, or null at the end of the stream. */
    String readLine() throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        boolean tooLong = false;
        while (true) {
            if (position == limit) {
                int read = in.read(buffer, 0, buffer.length);
                if (read < 0) {
                    // An unterminated last line is not a message: the stream was cut.
                    return null;
                }
                position = 0;
                limit = read;
                continue;
            }
            int start = position;
            while (position < limit && buffer[position] != '\n') {
                position++;
            }
            int chunk = position - start;
            if (!tooLong) {
                if (line.size() + chunk > Protocol.MAX_LINE_BYTES) {
                    tooLong = true;
                    line = null;
                } else {
                    line.write(buffer, start, chunk);
                }
            }
            if (position < limit) {
                position++; // the line feed
                return tooLong ? TOO_LONG : new String(line.toByteArray(), UTF_8);
            }
        }
    }
}
