package io.github.kyoonit.mas.session;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadInfo;

/**
 * Ends the JVM when the game does not finish closing once the session is over (COMP-01).
 *
 * <p>Minecraft 1.12.2 sometimes never returns from the shutdown of its sound system (paulscode
 * {@code SoundSystem.cleanup}: the game log shows {@code SoundSystem shutting down...} and never
 * {@code Author: Paul Lamb}), which the game runs after it has asked its integrated server to save
 * and stop. The engine then kills the process when {@code stopMs} runs out and reports an unclean
 * stop, although the session ended in order: {@code bye} written, world saved.
 *
 * <p>An adapter calls {@link #arm} on the game thread when the client begins to close without a
 * crash, after {@link MasAgent#clientStopping}. Nothing happens unless the agent wrote its
 * {@code bye}. The guard then waits on a daemon thread, which a JVM that exits by itself ends:
 * <ol>
 * <li>for the thread that saves the world (the integrated server's) to end, at most
 * {@value #DEFAULT_SAVE_WAIT_MS} ms; if it still runs, the guard writes a warning, with where the
 * game thread and that thread are, and does nothing more: the exit stays the game's, and past
 * {@code stopMs} the engine's (a world whose save has not ended is never cut short by the guard,
 * although the game's own {@code System.exit(0)} does not wait for that save either);</li>
 * <li>{@value #DEFAULT_GRACE_MS} ms more (the sound system's shutdown takes about 0.2 s).</li>
 * </ol>
 * It then writes a warning that says so, with where the game thread is, and halts the JVM with
 * status 0, the status of the game's own {@code System.exit(0)} at the end of a close without a
 * crash. The connection is closed by then: the warnings go to stderr, hence to the session's
 * {@code game.log}.
 */
public final class ExitGuard {
    static final long DEFAULT_SAVE_WAIT_MS = 10000;
    static final long DEFAULT_GRACE_MS = 3000;
    /** The status of {@code System.exit(0)} at the end of the game's own close. */
    static final int EXIT_STATUS = 0;
    private static final int MAX_FRAMES = 16;

    /** Where the guard's warnings go: {@link MasAgent#log} in production. */
    interface Sink {
        void log(String level, String message);
    }

    private static final MasAgent.Halter RUNTIME_HALT = new MasAgent.Halter() {
        @Override
        public void halt(int status) {
            Runtime.getRuntime().halt(status);
        }
    };

    private final Thread worldSaver;
    private final Thread gameThread;
    private final long saveWaitMs;
    private final long graceMs;
    private final MasAgent.Halter halter;
    private final Sink sink;

    ExitGuard(Thread worldSaver, Thread gameThread, long saveWaitMs, long graceMs, MasAgent.Halter halter,
            Sink sink) {
        this.worldSaver = worldSaver;
        this.gameThread = gameThread;
        this.saveWaitMs = saveWaitMs;
        this.graceMs = graceMs;
        this.halter = halter;
        this.sink = sink;
    }

    /**
     * Arms the guard, on the game thread, as the client begins to close without a crash.
     *
     * @param agent the session's agent; nothing happens unless it has written its {@code bye}
     * @param worldSaver the thread that saves the world on close (the integrated server's), or null
     *     when no world is open
     * @return whether the guard was armed
     */
    public static boolean arm(MasAgent agent, Thread worldSaver) {
        return arm(agent, worldSaver, DEFAULT_SAVE_WAIT_MS, DEFAULT_GRACE_MS, RUNTIME_HALT);
    }

    static boolean arm(final MasAgent agent, Thread worldSaver, long saveWaitMs, long graceMs,
            MasAgent.Halter halter) {
        if (agent == null || !agent.saidBye()) {
            return false;
        }
        new ExitGuard(worldSaver, Thread.currentThread(), saveWaitMs, graceMs, halter, new Sink() {
            @Override
            public void log(String level, String message) {
                agent.log(level, message);
            }
        }).start();
        return true;
    }

    Thread start() {
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                guard();
            }
        }, "mas-exit-guard");
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private void guard() {
        try {
            if (worldSaver != null) {
                worldSaver.join(saveWaitMs);
                if (worldSaver.isAlive()) {
                    sink.log("warn", "the world is still being saved " + saveWaitMs
                            + " ms after the client began to close: the agent leaves the exit to the game");
                    describe("game thread", gameThread);
                    describe("world saver", worldSaver);
                    return;
                }
            }
            Thread.sleep(graceMs);
        } catch (InterruptedException e) {
            return;
        }
        sink.log("warn", "the game had not exited " + graceMs + " ms after the session ended (bye written, "
                + (worldSaver == null ? "no world open" : "world saved") + "): the agent ends the JVM with status "
                + EXIT_STATUS);
        describe("game thread", gameThread);
        halter.halt(EXIT_STATUS);
    }

    /** Writes where a thread is, and the owner of the lock it waits for, if any. */
    private void describe(String role, Thread thread) {
        try {
            ThreadInfo info = ManagementFactory.getThreadMXBean().getThreadInfo(thread.getId(), 0);
            sink.log("warn", role + " " + where(thread, info));
            Thread owner = info == null ? null : find(info.getLockOwnerId());
            if (owner != null) {
                sink.log("warn", "lock owner " + where(owner, null));
            }
        } catch (RuntimeException e) {
            sink.log("warn", role + " " + thread.getName() + ": no stack (" + e + ")");
        }
    }

    /** Name, state, lock and the first frames of a thread, on one line. */
    private static String where(Thread thread, ThreadInfo info) {
        StringBuilder text = new StringBuilder(thread.getName()).append(" (").append(thread.getState());
        if (info != null && info.getLockName() != null) {
            text.append(" on ").append(info.getLockName());
            if (info.getLockOwnerName() != null) {
                text.append(" held by ").append(info.getLockOwnerName());
            }
        }
        text.append(')');
        StackTraceElement[] frames = thread.getStackTrace();
        for (int i = 0; i < frames.length && i < MAX_FRAMES; i++) {
            text.append(i == 0 ? " at " : " < ").append(frames[i]);
        }
        if (frames.length > MAX_FRAMES) {
            text.append(" < ...");
        }
        return text.toString();
    }

    private static Thread find(long id) {
        if (id < 0) {
            return null;
        }
        for (Thread thread : Thread.getAllStackTraces().keySet()) {
            if (thread.getId() == id) {
                return thread;
            }
        }
        return null;
    }
}
