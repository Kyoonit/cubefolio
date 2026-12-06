package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.session.AgentConfig;
import net.fabricmc.api.ClientModInitializer;

/**
 * Client entry point. The adapter is inert unless the engine passed the session properties
 * ({@code mas.port}, {@code mas.token}): without them {@link AgentConfig#fromSystemProperties()}
 * returns null, nothing is installed and every mixin hook returns at once.
 */
public final class LegacyClient implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        AgentConfig config;
        try {
            config = AgentConfig.fromSystemProperties();
        } catch (RuntimeException failure) {
            // Bad session properties: stay inert rather than touch the game, but say why.
            System.err.println("[mas] agent disabled: " + failure.getMessage());
            return;
        }
        if (config == null) {
            // Inert: no thread, no connection, no world. AgentConfig already explained an incomplete
            // set of properties; one plain line says when there was none at all.
            if (System.getProperty("mas.port") == null && System.getProperty("mas.token") == null) {
                System.err.println("[mas] agent inactive: no session properties");
            }
            return;
        }
        Hooks.activate(config);
    }
}
