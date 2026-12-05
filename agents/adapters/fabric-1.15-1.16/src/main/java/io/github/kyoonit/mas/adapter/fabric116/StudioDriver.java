package io.github.kyoonit.mas.adapter.fabric116;

import io.github.kyoonit.mas.bridge.StudioListener;
import io.github.kyoonit.mas.bridge.StudioReport;
import io.github.kyoonit.mas.bridge.StudioSettings;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.resources.language.LanguageManager;
import net.minecraft.commands.Commands;
import net.minecraft.core.Registry;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.GameRules;

/**
 * Enters the studio world (D-09) on the game thread: a flat void, creative, peaceful, with time,
 * weather, spawning and random ticks stopped. Driven by {@link AgentHooks#onLoop} once per client loop.
 */
final class StudioDriver {
    private static final long TIMEOUT_NANOS = 180_000_000_000L;
    private static final int SETTLE_FRAMES = 20;

    private enum Phase { IDLE, OPENING, FREEZING, SETTLING, DONE }

    private Phase phase = Phase.IDLE;
    private StudioSettings settings;
    private StudioListener listener;
    private String world;
    private boolean created;
    private long startedNanos;
    private int frames;
    private CompletableFuture<Void> freeze;

    /** Game thread. Starts the entry; the rest happens in {@link #tick}. */
    void begin(StudioSettings requested, StudioListener requestedListener) {
        if (phase != Phase.IDLE) {
            requestedListener.failed("studio_failed", "the studio was already entered or is being entered");
            return;
        }
        settings = requested;
        listener = requestedListener;
        startedNanos = System.nanoTime();
        try {
            Minecraft mc = Minecraft.getInstance();
            world = "mas-studio-" + SharedConstants.getCurrentVersion().getName();
            selectLanguage(mc);
            phase = Phase.OPENING;
            openWorld(mc);
        } catch (Throwable failure) {
            fail("cannot open the studio world: " + failure);
        }
    }

    /** Game thread, every client loop iteration. */
    void tick(Minecraft mc) {
        if (phase == Phase.IDLE || phase == Phase.DONE) {
            return;
        }
        try {
            if (System.nanoTime() - startedNanos > TIMEOUT_NANOS) {
                fail("the studio world did not become ready within " + TIMEOUT_NANOS / 1_000_000_000L + " s"
                        + (mc.screen != null ? " (screen shown: " + mc.screen.getClass().getName() + ")" : ""));
                return;
            }
            switch (phase) {
                case OPENING:
                    open(mc);
                    break;
                case FREEZING:
                    if (!freeze.isDone()) {
                        return;
                    }
                    freeze.join();
                    frames = 0;
                    phase = Phase.SETTLING;
                    break;
                case SETTLING:
                    if (mc.screen != null) {
                        frames = 0;
                        return;
                    }
                    if (++frames < SETTLE_FRAMES) {
                        return;
                    }
                    // The report first: a failure while it is made is still reported (fail() ignores DONE).
                    StudioReport report = report(mc);
                    phase = Phase.DONE;
                    listener.ready(report);
                    break;
                default:
                    break;
            }
        } catch (Throwable failure) {
            fail("the studio world could not be prepared: " + failure);
        }
    }

    private void open(Minecraft mc) {
        final MinecraftServer server = mc.getSingleplayerServer();
        if (mc.level == null || mc.player == null || server == null || mc.screen != null
                || mc.getOverlay() != null) {
            return;
        }
        freeze = new CompletableFuture<>();
        server.execute(() -> {
            try {
                freezeWorld(server);
                freeze.complete(null);
            } catch (Throwable failure) {
                freeze.completeExceptionally(failure);
            }
        });
        phase = Phase.FREEZING;
    }

    private void fail(String message) {
        if (phase == Phase.DONE) {
            return;
        }
        phase = Phase.DONE;
        listener.failed("studio_failed", message);
    }

    private void selectLanguage(Minecraft mc) {
        LanguageManager languages = mc.getLanguageManager();
        String wanted = settings.language;
        if (wanted == null || wanted.equals(languages.getSelected().getCode())) {
            return;
        }
        // The type of a language is LanguageInfo from 1.16 and Language before: left to the compiler.
        if (languages.getLanguage(wanted) != null) {
            mc.options.languageCode = wanted;
            languages.setSelected(languages.getLanguage(wanted));
            mc.reloadResourcePacks();
        }
    }

    private void openWorld(Minecraft mc) {
        if (mc.getLevelSource().levelExists(world)) {
            created = false;
            // An unreadable world shows an error screen: the timeout then names that screen.
            StudioWorld.open(mc, world);
            return;
        }
        created = true;
        // The void flat world, created the way this version's world creation screen does it (a source
        // variant, D-57).
        StudioWorld.create(mc, world);
    }

    /** Server thread. An opened world gets the same settings as a created one. */
    private void freezeWorld(MinecraftServer server) {
        server.setDifficulty(Difficulty.PEACEFUL, true);
        GameRules rules = server.getGameRules();
        rules.getRule(GameRules.RULE_DAYLIGHT).set(false, server);
        rules.getRule(GameRules.RULE_WEATHER_CYCLE).set(false, server);
        rules.getRule(GameRules.RULE_DOMOBSPAWNING).set(false, server);
        Commands commands = server.getCommands();
        // The random tick rule has no setter in 1.16.5: the game's own command sets it.
        commands.performCommand(server.createCommandSourceStack(), "gamerule randomTickSpeed 0");
        commands.performCommand(server.createCommandSourceStack(), "time set " + settings.frozenTime);
        commands.performCommand(server.createCommandSourceStack(), "weather clear");
    }

    private StudioReport report(Minecraft mc) {
        List<String> languages = new ArrayList<>();
        mc.getLanguageManager().getLanguages().forEach(info -> languages.add(info.getCode()));
        return new StudioReport(Registry.ITEM.keySet().size(), Registry.BLOCK.keySet().size(),
                Registry.ENTITY_TYPE.keySet().size(), languages, world, created);
    }
}
