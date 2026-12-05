package io.github.kyoonit.mas.adapter.fabric1205;

import io.github.kyoonit.mas.session.AgentConfig;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.fml.common.Mod;

/**
 * Entry point on NeoForge (D-228), in the package of the Fabric family's code it shares, and doing what
 * its Fabric client entry does. Without the session properties of the engine ({@code mas.port},
 * {@code mas.token}) nothing happens at all: no thread, no file, no world, and the mixin hooks return
 * at once. Client only: NeoForge never constructs it on a server.
 */
@Mod(value = "mas_agent", dist = Dist.CLIENT)
public final class NeoForgeClient {
    public NeoForgeClient() {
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
        AgentHooks.activate(config);
    }
}
