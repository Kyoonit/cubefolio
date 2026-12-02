package io.github.kyoonit.mas.adapter.fabric121;

import com.mojang.blaze3d.systems.RenderSystem;
import io.github.kyoonit.mas.bridge.GameBridge;
import io.github.kyoonit.mas.bridge.GameDescription;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.StudioListener;
import io.github.kyoonit.mas.bridge.StudioSettings;
import io.github.kyoonit.mas.adapter.fabric121.render.Fabric121RenderBackend;
import io.github.kyoonit.mas.protocol.HelloBody;
import io.github.kyoonit.mas.session.AgentInfo;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Player;

/**
 * The game side of the common agent: facts about this game, the studio world, the render backend,
 * the clean stop. Created on the game thread.
 */
final class Fabric121Bridge implements GameBridge {
    private static final long DESCRIBE_TIMEOUT_SECONDS = 30;
    /**
     * Largest canvas offered, below the device limit: 8192 is proven (wave 01, D-16 table), covers
     * 2048 px with a supersample of 4, and keeps one RGBA pass (256 MiB) within a Java array.
     */
    static final int MAX_CANVAS_CAP = 8192;

    private final AgentInfo info;
    private final StudioDriver studio = new StudioDriver();
    private final int maxCanvas;
    private final Fabric121RenderBackend backend;
    private volatile boolean shutdownRequested;

    Fabric121Bridge(AgentInfo info) {
        this.info = info;
        int deviceLimit = Fabric121RenderBackend.deviceTextureLimit();
        this.maxCanvas = Math.max(1, Math.min(MAX_CANVAS_CAP, deviceLimit));
        this.backend = new Fabric121RenderBackend(maxCanvas);
    }

    @Override
    public RenderBackend renderBackend() {
        return backend;
    }

    StudioDriver studio() {
        return studio;
    }

    boolean shutdownRequested() {
        return shutdownRequested;
    }

    @Override
    public GameDescription describe() {
        Minecraft mc = Minecraft.getInstance();
        if (mc.isSameThread()) {
            return read();
        }
        // The graphics device belongs to the game thread: ask it, and wait for the answer.
        CompletableFuture<GameDescription> answer = new CompletableFuture<>();
        mc.execute(() -> {
            try {
                answer.complete(read());
            } catch (Throwable failure) {
                answer.completeExceptionally(failure);
            }
        });
        try {
            return answer.get(DESCRIBE_TIMEOUT_SECONDS, TimeUnit.SECONDS);
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted while describing the game", failure);
        } catch (ExecutionException | TimeoutException failure) {
            throw new IllegalStateException("cannot describe the game: " + failure, failure);
        }
    }

    private GameDescription read() {
        String loaderVersion = FabricLoader.getInstance().getModContainer("fabricloader")
                .map(mod -> mod.getMetadata().getVersion().getFriendlyString()).orElse(info.loaderVersion);
        var device = RenderSystem.getDevice();
        String api = device.getBackendName().toLowerCase(Locale.ROOT).contains("vulkan") ? "vulkan" : "opengl";
        // Inventory icons, block views and creative variants (wave 03), entity portraits (wave 04); no
        // direct alpha read (D-08: double pass only), and the window is not hidden by this agent.
        return new GameDescription(
                new HelloBody.Agent(info.family, info.agentVersion, info.renderRevision),
                new HelloBody.Game(SharedConstants.getCurrentVersion().name(), "fabric " + loaderVersion,
                        System.getProperty("java.version")),
                new HelloBody.Gpu(api, device.getVendor(), device.getRenderer()),
                new HelloBody.Capabilities(true, true, true, true, false, false, maxCanvas));
    }

    @Override
    public void enterStudio(StudioSettings settings, StudioListener listener) {
        Minecraft.getInstance().execute(() -> studio.begin(settings, listener));
    }

    @Override
    public void shutdown(String reason) {
        shutdownRequested = true;
        Minecraft mc = Minecraft.getInstance();
        mc.execute(() -> {
            reportStudioWorld(mc);
            mc.stop();
        });
    }

    /**
     * Says, in the session journal, what the studio world holds when the session ends: entities drawn
     * for a portrait are never added to it (wave 04, 6.3), so only the camera player is expected.
     */
    private static void reportStudioWorld(Minecraft mc) {
        ClientLevel level = mc.level;
        if (level == null) {
            return;
        }
        int players = 0;
        int others = 0;
        for (Entity entity : level.entitiesForRendering()) {
            if (entity instanceof Player) {
                players++;
            } else {
                others++;
            }
        }
        AgentHooks.log(others == 0 ? "info" : "warn", "studio world at shutdown: " + others
                + " entities besides " + players + " player(s)");
    }
}
