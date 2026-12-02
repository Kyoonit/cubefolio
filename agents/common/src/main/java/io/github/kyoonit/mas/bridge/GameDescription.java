package io.github.kyoonit.mas.bridge;

import io.github.kyoonit.mas.protocol.HelloBody;

/** What {@link GameBridge#describe()} returns: the {@code hello} body without token and protocol. */
public final class GameDescription {
    public final HelloBody.Agent agent;
    public final HelloBody.Game game;
    public final HelloBody.Gpu gpu;
    public final HelloBody.Capabilities capabilities;

    public GameDescription(HelloBody.Agent agent, HelloBody.Game game, HelloBody.Gpu gpu,
            HelloBody.Capabilities capabilities) {
        if (agent == null || game == null || gpu == null || capabilities == null) {
            throw new NullPointerException("agent, game, gpu and capabilities are required");
        }
        this.agent = agent;
        this.game = game;
        this.gpu = gpu;
        this.capabilities = capabilities;
    }
}
