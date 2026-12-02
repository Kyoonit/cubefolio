package io.github.kyoonit.mas.session;

import java.io.PrintStream;
import java.util.Properties;

/**
 * Session properties given by the engine on the command line: {@code -Dmas.port}, {@code -Dmas.token},
 * {@code -Dmas.session}, {@code -Dmas.out}. Without {@code mas.port} and {@code mas.token}, the agent
 * does nothing at all (docs/ARCHITECTURE.md, 3.5).
 */
public final class AgentConfig {
    public final int port;
    public final String token;
    public final String session;
    /** Session folder where images are written (wave 03 onwards); may be null in wave 02. */
    public final String outDir;

    public AgentConfig(int port, String token, String session, String outDir) {
        this.port = port;
        this.token = token;
        this.session = session;
        this.outDir = outDir;
    }

    /**
     * The session properties of this JVM, or null when the game was not launched by the engine
     * (then the adapter must not touch the game). Properties present but invalid: one line on
     * stderr, then null.
     */
    public static AgentConfig fromSystemProperties() {
        return fromProperties(System.getProperties(), System.err);
    }

    /**
     * Same as {@link #fromSystemProperties()} for any property set; problems are written to
     * {@code err} (never null). Neither {@code mas.port} nor {@code mas.token} present: null and
     * nothing written, the agent stays totally inert.
     */
    static AgentConfig fromProperties(Properties properties, PrintStream err) {
        String portText = properties.getProperty("mas.port");
        String token = properties.getProperty("mas.token");
        if (portText == null && token == null) {
            return null;
        }
        if (portText == null) {
            err.println("[mas] mas.port is missing: the agent stays inactive");
            return null;
        }
        if (token == null || token.trim().isEmpty()) {
            err.println("[mas] mas.token is missing or empty: the agent stays inactive");
            return null;
        }
        int port;
        try {
            port = Integer.parseInt(portText.trim());
        } catch (NumberFormatException e) {
            port = 0;
        }
        if (port < 1 || port > 65535) {
            err.println("[mas] mas.port must be an integer from 1 to 65535: the agent stays inactive");
            return null;
        }
        return new AgentConfig(port, token, properties.getProperty("mas.session"), properties.getProperty("mas.out"));
    }
}
