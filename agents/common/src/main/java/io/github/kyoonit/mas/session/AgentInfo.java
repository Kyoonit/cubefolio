package io.github.kyoonit.mas.session;

import java.io.IOException;
import java.io.InputStream;
import java.util.Properties;

/**
 * Build facts of an agent jar, written into it by Gradle ({@code processResources} fills
 * {@code /mas_agent.properties} from the adapter's gradle.properties) so that they have a single
 * source. The classes of agents/common are copied into the adapter's jar, next to that file, so
 * {@link #load()} finds it through this class.
 */
public final class AgentInfo {
    /** Name of the resource at the root of the agent jar. */
    public static final String RESOURCE = "mas_agent.properties";

    public final String family;
    public final String agentVersion;
    public final long renderRevision;
    public final String loaderVersion;

    private AgentInfo(Properties p) {
        this.family = required(p, "family");
        this.agentVersion = required(p, "agentVersion");
        String revision = required(p, "renderRevision");
        try {
            this.renderRevision = Long.parseLong(revision);
        } catch (NumberFormatException failure) {
            throw new IllegalStateException(RESOURCE + ": renderRevision is not an integer: " + revision, failure);
        }
        this.loaderVersion = required(p, "loaderVersion");
    }

    /** The facts of the jar this class was loaded from; an explicit error when absent or unreadable. */
    public static AgentInfo load() {
        try (InputStream in = AgentInfo.class.getResourceAsStream("/" + RESOURCE)) {
            return read(in);
        } catch (IOException failure) {
            throw new IllegalStateException("cannot read " + RESOURCE, failure);
        }
    }

    /** Reads the facts from {@code in} (null: the resource is missing); does not close it. */
    static AgentInfo read(InputStream in) {
        if (in == null) {
            throw new IllegalStateException(RESOURCE + " is missing from the agent jar");
        }
        Properties properties = new Properties();
        try {
            properties.load(in);
        } catch (IOException failure) {
            throw new IllegalStateException("cannot read " + RESOURCE, failure);
        }
        return new AgentInfo(properties);
    }

    private static String required(Properties p, String key) {
        String value = p.getProperty(key);
        if (value == null || value.isEmpty()) {
            throw new IllegalStateException(RESOURCE + " lacks " + key);
        }
        return value;
    }
}
