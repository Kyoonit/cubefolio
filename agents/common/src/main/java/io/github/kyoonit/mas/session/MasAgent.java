package io.github.kyoonit.mas.session;

import io.github.kyoonit.mas.bridge.GameBridge;
import io.github.kyoonit.mas.bridge.GameDescription;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.StudioListener;
import io.github.kyoonit.mas.bridge.StudioReport;
import io.github.kyoonit.mas.bridge.StudioSettings;
import io.github.kyoonit.mas.protocol.CancelBody;
import io.github.kyoonit.mas.protocol.DecodeResult;
import io.github.kyoonit.mas.protocol.EnumerateBody;
import io.github.kyoonit.mas.protocol.ErrorBody;
import io.github.kyoonit.mas.protocol.HeartbeatBody;
import io.github.kyoonit.mas.protocol.HelloBody;
import io.github.kyoonit.mas.protocol.LogBody;
import io.github.kyoonit.mas.protocol.Message;
import io.github.kyoonit.mas.protocol.MessageBody;
import io.github.kyoonit.mas.protocol.MessageCodec;
import io.github.kyoonit.mas.protocol.Protocol;
import io.github.kyoonit.mas.protocol.ReadyBody;
import io.github.kyoonit.mas.protocol.ReasonBody;
import io.github.kyoonit.mas.protocol.RenderBody;
import io.github.kyoonit.mas.protocol.WelcomeBody;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * The common agent, as an adapter sees it. The adapter's entry point does:
 *
 * <pre>
 * AgentConfig config = AgentConfig.fromSystemProperties();
 * if (config == null) return;               // not launched by the engine: do nothing
 * ...once the game window exists:
 * MasAgent agent = MasAgent.start(config, bridge);
 * ...when the client closes for any reason:
 * agent.clientStopping("window_closed");
 * </pre>
 *
 * <h2>Threads</h2>
 * <ul>
 * <li>{@code mas-agent} (daemon): connects, sends {@code hello}, waits for {@code welcome}, enters the
 * studio, then reads engine messages until the connection ends.</li>
 * <li>{@code mas-heartbeat} (daemon): one {@code heartbeat} every 2 seconds from the welcome on,
 * whatever the game thread is doing.</li>
 * <li>{@code mas-watchdog} (daemon): started only when the engine is lost or the session is aborted;
 * see below.</li>
 * <li>{@code mas-encoder} (daemon, wave 03): composes, encodes and writes the images of the
 * {@link JobScheduler}, whose drawing happens on the game's render thread through
 * {@link #renderFrame}.</li>
 * </ul>
 * Writes to the socket go through one synchronized writer, so lines never interleave. The bridge is
 * called from {@code mas-agent} (describe, enterStudio) and, for shutdown, from whichever thread
 * detects the end of the session (the reader, the heartbeat writer, a caller of {@code log}): it must
 * accept any thread, as {@link GameBridge} says.
 *
 * <h2>No orphan Java</h2>
 * The engine launches the game and owns its life. If the engine disappears (crash, kill: the stream
 * ends or fails, or the connection was never possible), the agent asks the game to close with
 * {@code bridge.shutdown("engine_disconnected")}. If the JVM is still alive after
 * {@value #DEFAULT_HALT_GRACE_MS} ms (a hung game that ignores the request), the watchdog calls
 * {@code Runtime.halt}: nothing is left running when the engine is gone. A session aborted by the
 * agent (refused handshake, fatal engine error, studio failure) is closed the same way.
 */
public final class MasAgent {
    static final long DEFAULT_CONNECT_TIMEOUT_MS = 5000;
    static final long DEFAULT_WELCOME_TIMEOUT_MS = 10000;
    static final long DEFAULT_HEARTBEAT_INTERVAL_MS = 2000;
    static final long DEFAULT_HALT_GRACE_MS = 15000;
    /** Exit status of {@code Runtime.halt} when the watchdog fires. */
    static final int HALT_STATUS = 70;

    private static final Charset UTF_8 = Charset.forName("UTF-8");
    private static final int MAX_FIELD_CHARS = 2000;

    /** Delays of the agent, injectable so that tests never wait for real. */
    static final class Timing {
        final long connectTimeoutMs;
        final long welcomeTimeoutMs;
        final long heartbeatIntervalMs;
        final long haltGraceMs;

        Timing(long connectTimeoutMs, long welcomeTimeoutMs, long heartbeatIntervalMs, long haltGraceMs) {
            this.connectTimeoutMs = connectTimeoutMs;
            this.welcomeTimeoutMs = welcomeTimeoutMs;
            this.heartbeatIntervalMs = heartbeatIntervalMs;
            this.haltGraceMs = haltGraceMs;
        }

        static Timing defaults() {
            return new Timing(DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_WELCOME_TIMEOUT_MS, DEFAULT_HEARTBEAT_INTERVAL_MS,
                    DEFAULT_HALT_GRACE_MS);
        }
    }

    /** What the watchdog does when the JVM outlives the engine; {@code Runtime.halt} in production. */
    interface Halter {
        void halt(int status);
    }

    private static final Halter RUNTIME_HALT = new Halter() {
        @Override
        public void halt(int status) {
            Runtime.getRuntime().halt(status);
        }
    };

    private final AgentConfig config;
    private final GameBridge bridge;
    private final Timing timing;
    private final Halter halter;

    private final AtomicLong nextId = new AtomicLong(1);
    /** Guards every write to the socket and the hello/closed flags. */
    private final Object writeLock = new Object();
    private final AtomicBoolean closing = new AtomicBoolean();
    private final AtomicBoolean watchdogStarted = new AtomicBoolean();
    private final AtomicBoolean studioAnswered = new AtomicBoolean();

    private volatile String state = "loading";
    private volatile Socket socket;
    private volatile Thread heartbeatThread;
    /** Enumeration and render jobs; created after {@code describe}, before the read loop. */
    private volatile JobScheduler scheduler;
    // Guarded by writeLock.
    private OutputStream out;
    private boolean helloSent;
    private boolean byeSent;
    /** The bye was written and flushed without error. */
    private boolean byeWritten;
    private boolean connectionClosed;

    private MasAgent(AgentConfig config, GameBridge bridge, Timing timing, Halter halter) {
        this.config = config;
        this.bridge = bridge;
        this.timing = timing;
        this.halter = halter;
    }

    /** Connects to the engine on a daemon thread and runs the session. Returns at once. */
    public static MasAgent start(AgentConfig config, GameBridge bridge) {
        return start(config, bridge, Timing.defaults(), RUNTIME_HALT);
    }

    static MasAgent start(AgentConfig config, GameBridge bridge, Timing timing, Halter halter) {
        if (config == null || bridge == null) {
            throw new NullPointerException("config and bridge are required");
        }
        final MasAgent agent = new MasAgent(config, bridge, timing, halter);
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                agent.run();
            }
        }, "mas-agent");
        thread.setDaemon(true);
        thread.start();
        return agent;
    }

    /**
     * Sends a {@code log} message to the engine (when connected) and writes it on stderr prefixed
     * {@code [mas]}. An unknown level is sent as {@code info}.
     */
    public void log(String level, String message) {
        String shownLevel = Protocol.LOG_LEVELS.contains(level) ? level : "info";
        String text = message == null || message.isEmpty() ? "(empty message)" : truncate(message);
        System.err.println("[mas] " + shownLevel + ": " + text);
        send(new LogBody(shownLevel, text));
    }

    /**
     * Gives the job scheduler its turn on the render thread. The adapter calls it once per frame,
     * on the render thread, at a point where off-screen drawing is allowed (wave 03). Returns
     * quickly: it runs job steps until a readback must be awaited or a small time budget is spent
     * ({@link JobScheduler#onRenderFrame}); a queued enumeration runs here too and may take
     * seconds. Does nothing before the session has a scheduler. Never throws.
     */
    public void renderFrame() {
        JobScheduler jobs = scheduler;
        if (jobs == null) {
            return;
        }
        try {
            jobs.onRenderFrame();
        } catch (Throwable t) {
            System.err.println("[mas] the job scheduler failed: " + t);
        }
    }

    /**
     * The client is closing (window closed by the user, crash handler, shutdown done): says
     * {@code bye} once, flushes and closes the connection. Idempotent, safe between threads; no
     * message is sent when the session never got to {@code hello}.
     */
    public void clientStopping(String reason) {
        closing.set(true);
        state = "stopping";
        String text = reason == null || reason.isEmpty() ? "client_stopping" : truncate(reason);
        synchronized (writeLock) {
            if (helloSent && !byeSent && !connectionClosed) {
                byeSent = true;
                try {
                    writeLocked(Message.of(newId(), null, ReasonBody.bye(text)));
                    byeWritten = true;
                } catch (IOException e) {
                    // The engine is already gone; nothing more to say.
                }
            }
        }
        closeConnection();
    }

    /**
     * Whether this agent wrote and flushed its {@code bye}: the session ended in order and the
     * engine knows it ({@link ExitGuard}). False when the session never reached {@code hello} or the
     * connection was lost first.
     */
    public boolean saidBye() {
        synchronized (writeLock) {
            return byeWritten;
        }
    }

    // ---- session ----------------------------------------------------------------------------

    private void run() {
        try {
            runSession();
        } catch (Throwable t) {
            System.err.println("[mas] the agent failed: " + t);
            fatalAndAbort("agent_failed", "the agent failed: " + t, "agent_failed");
        }
    }

    private void runSession() throws IOException {
        Socket connection = new Socket();
        try {
            connection.connect(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), config.port),
                    (int) timing.connectTimeoutMs);
        } catch (IOException e) {
            closeQuietly(connection);
            engineLost("cannot connect to the engine on port " + config.port + ": " + e);
            return;
        }
        if (closing.get()) {
            closeQuietly(connection);
            return;
        }
        connection.setTcpNoDelay(true);
        socket = connection;
        InputStream in = connection.getInputStream();
        synchronized (writeLock) {
            out = connection.getOutputStream();
        }
        LineReader reader = new LineReader(in);

        GameDescription description = bridge.describe();
        scheduler = new JobScheduler(renderBackend(), config.outDir, new JobScheduler.Outbox() {
            @Override
            public void send(String re, MessageBody body) {
                sendRe(re, body);
            }

            @Override
            public void log(String level, String message) {
                MasAgent.this.log(level, message);
            }
        });
        if (closing.get()) {
            scheduler.close();
        }
        List<Long> versions = new ArrayList<Long>();
        for (Integer version : Protocol.SUPPORTED_VERSIONS) {
            versions.add(Long.valueOf(version.longValue()));
        }
        HelloBody hello = new HelloBody(config.token, versions, description.agent, description.game, description.gpu,
                description.capabilities);
        synchronized (writeLock) {
            if (connectionClosed) {
                return;
            }
            try {
                writeLocked(Message.of(newId(), null, hello));
            } catch (IOException e) {
                engineLost("cannot send hello: " + e);
                return;
            }
            helloSent = true;
        }

        WelcomeBody welcome = awaitWelcome(connection, reader);
        if (welcome == null) {
            return;
        }
        startHeartbeats();
        enterStudio(welcome);
        readLoop(reader);
    }

    /** Returns the welcome, or null after having ended the session. */
    private WelcomeBody awaitWelcome(Socket connection, LineReader reader) throws IOException {
        connection.setSoTimeout((int) timing.welcomeTimeoutMs);
        String line;
        try {
            line = reader.readLine();
        } catch (SocketTimeoutException e) {
            fatalAndAbort("welcome_timeout", "the engine did not answer hello in " + timing.welcomeTimeoutMs + " ms",
                    "welcome_timeout");
            return null;
        } catch (IOException e) {
            engineLost("connection lost before welcome: " + e);
            return null;
        }
        connection.setSoTimeout(0);
        if (line == null) {
            engineLost("the engine closed the connection before welcome");
            return null;
        }
        if (line == LineReader.TOO_LONG) {
            fatalAndAbort("handshake_failed", "answer to hello longer than " + Protocol.MAX_LINE_BYTES + " bytes",
                    "handshake_failed");
            return null;
        }
        DecodeResult result = MessageCodec.decode(line);
        if (!result.isOk()) {
            fatalAndAbort("handshake_failed", "invalid answer to hello (" + result.error().code() + "): "
                    + result.detail(), "handshake_failed");
            return null;
        }
        MessageBody body = result.message().body();
        if (body instanceof ErrorBody) {
            ErrorBody error = (ErrorBody) body;
            System.err.println("[mas] the engine refused the session: " + error.code + ": " + error.message);
            abort("engine_refused");
            return null;
        }
        if (!(body instanceof WelcomeBody)) {
            fatalAndAbort("handshake_failed", "expected welcome, got " + result.message().type(), "handshake_failed");
            return null;
        }
        WelcomeBody welcome = (WelcomeBody) body;
        boolean supported = false;
        for (Integer version : Protocol.SUPPORTED_VERSIONS) {
            supported |= version.longValue() == welcome.protocol;
        }
        if (!supported) {
            fatalAndAbort("protocol_mismatch", "the engine chose protocol version " + welcome.protocol
                    + "; this agent speaks " + Protocol.SUPPORTED_VERSIONS + ". Update the agent or the application.",
                    "protocol_mismatch");
            return null;
        }
        return welcome;
    }

    private void enterStudio(WelcomeBody welcome) {
        StudioListener listener = new StudioListener() {
            @Override
            public void ready(StudioReport report) {
                if (!studioAnswered.compareAndSet(false, true) || closing.get()) {
                    return;
                }
                // A ready that cannot be built or encoded (no language, say) would never reach the
                // engine, which would wait for it until its ready timeout: the studio failed, said at
                // once with the reason (failed() is refused once the studio has answered).
                ReadyBody body;
                try {
                    body = new ReadyBody(report.items, report.blocks, report.entities, report.languages,
                            report.world, report.created);
                } catch (RuntimeException e) {
                    fatalAndAbort("studio_failed", "the ready report could not be made: " + e, "studio_failed");
                    return;
                }
                state = "idle";
                JobScheduler jobs = scheduler;
                if (jobs != null) {
                    jobs.setReady();
                }
                String unsent = sendRe(null, body);
                if (unsent != null) {
                    fatalAndAbort("studio_failed", "the ready message could not be sent: " + unsent, "studio_failed");
                }
            }

            @Override
            public void failed(String code, String message) {
                if (!studioAnswered.compareAndSet(false, true)) {
                    return;
                }
                String detail = message == null || message.isEmpty() ? String.valueOf(code) : message;
                fatalAndAbort("studio_failed", detail, "studio_failed");
            }
        };
        try {
            bridge.enterStudio(new StudioSettings(welcome.language, welcome.frozenTime), listener);
        } catch (RuntimeException e) {
            listener.failed("studio_failed", "the studio could not start: " + e);
        }
    }

    private void readLoop(LineReader reader) {
        while (true) {
            String line;
            try {
                line = reader.readLine();
            } catch (IOException e) {
                engineLost("connection error: " + e);
                return;
            }
            if (line == null) {
                engineLost("the engine closed the connection");
                return;
            }
            if (line == LineReader.TOO_LONG) {
                send(new ErrorBody("malformed", "line longer than " + Protocol.MAX_LINE_BYTES + " bytes", false));
                continue;
            }
            DecodeResult result = MessageCodec.decode(line);
            if (!result.isOk()) {
                sendRe(result.id(), new ErrorBody(result.error().code(), truncate(result.detail()), false));
                continue;
            }
            Message message = result.message();
            MessageBody body = message.body();
            if (body instanceof ReasonBody && "shutdown".equals(body.type())) {
                onShutdown(((ReasonBody) body).reason);
            } else if (body instanceof ErrorBody) {
                ErrorBody error = (ErrorBody) body;
                System.err.println("[mas] engine error " + error.code + ": " + error.message);
                if (error.fatal) {
                    abort("engine_error");
                    return;
                }
            } else if (body instanceof EnumerateBody) {
                scheduler.enumerate(message.id(), (EnumerateBody) body);
            } else if (body instanceof RenderBody) {
                scheduler.render(message.id(), (RenderBody) body);
            } else if (body instanceof CancelBody) {
                scheduler.cancel(message.id(), (CancelBody) body);
            } else {
                sendRe(message.id(), new ErrorBody("unsupported_message",
                        "message type \"" + message.type() + "\" is not handled by this agent", false));
            }
        }
    }

    private void onShutdown(String reason) {
        if (closing.compareAndSet(false, true)) {
            state = "stopping";
            callShutdown(reason);
        }
    }

    // ---- heartbeats -------------------------------------------------------------------------

    private void startHeartbeats() {
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                heartbeatLoop();
            }
        }, "mas-heartbeat");
        thread.setDaemon(true);
        heartbeatThread = thread;
        thread.start();
    }

    private void heartbeatLoop() {
        while (true) {
            synchronized (writeLock) {
                if (connectionClosed) {
                    return;
                }
            }
            Runtime runtime = Runtime.getRuntime();
            long usedMb = (runtime.totalMemory() - runtime.freeMemory()) / (1024 * 1024);
            String shown = state;
            String job = null;
            JobScheduler jobs = scheduler;
            if ("idle".equals(shown) && jobs != null) {
                shown = jobs.state();
                job = jobs.currentJob();
            }
            send(new HeartbeatBody(shown, job, usedMb));
            try {
                Thread.sleep(timing.heartbeatIntervalMs);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    // ---- ending -----------------------------------------------------------------------------

    /** The engine is gone (no connection, end of stream, network error): close the game. */
    private void engineLost(String detail) {
        if (closing.get()) {
            return; // expected: we are closing ourselves or the engine asked for it
        }
        System.err.println("[mas] engine lost: " + detail);
        abort("engine_disconnected");
    }

    /** Tells the engine the session cannot go on, then closes the game. */
    private void fatalAndAbort(String code, String message, String reason) {
        if (!closing.get()) {
            send(new ErrorBody(code, truncate(message), true));
        }
        abort(reason);
    }

    /**
     * Ends the session from the agent's side: closes the connection, asks the game to close and arms
     * the watchdog. Does nothing when the client is already closing.
     */
    private void abort(String reason) {
        if (!closing.compareAndSet(false, true)) {
            return;
        }
        state = "stopping";
        closeConnection();
        callShutdown(reason);
        startWatchdog();
    }

    /** The adapter's render access, or null when it has none or fails to give it. */
    private RenderBackend renderBackend() {
        try {
            return bridge.renderBackend();
        } catch (Throwable t) {
            System.err.println("[mas] bridge.renderBackend failed: " + t);
            return null;
        }
    }

    private void callShutdown(String reason) {
        try {
            bridge.shutdown(reason);
        } catch (Throwable t) {
            System.err.println("[mas] bridge.shutdown failed: " + t);
        }
    }

    private void startWatchdog() {
        if (!watchdogStarted.compareAndSet(false, true)) {
            return;
        }
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(timing.haltGraceMs);
                } catch (InterruptedException e) {
                    return;
                }
                System.err.println("[mas] the game did not close after " + timing.haltGraceMs + " ms: halting the JVM");
                halter.halt(HALT_STATUS);
            }
        }, "mas-watchdog");
        thread.setDaemon(true);
        thread.start();
    }

    private void closeConnection() {
        Socket connection;
        synchronized (writeLock) {
            if (connectionClosed) {
                return;
            }
            connectionClosed = true;
            connection = socket;
            if (out != null) {
                try {
                    out.flush();
                } catch (IOException e) {
                    // ignored: closing anyway
                }
            }
        }
        Thread heartbeat = heartbeatThread;
        if (heartbeat != null) {
            heartbeat.interrupt();
        }
        JobScheduler jobs = scheduler;
        if (jobs != null) {
            jobs.close();
        }
        if (connection != null) {
            try {
                connection.shutdownOutput();
            } catch (IOException e) {
                // ignored: closing anyway
            }
            closeQuietly(connection);
        }
    }

    private static void closeQuietly(Socket connection) {
        try {
            connection.close();
        } catch (IOException e) {
            // ignored
        }
    }

    // ---- writer -----------------------------------------------------------------------------

    private String newId() {
        return "a-" + nextId.getAndIncrement();
    }

    private void send(MessageBody body) {
        sendRe(null, body);
    }

    /**
     * Sends one message; a failure to write means the engine is lost. Never throws. Returns why the
     * message cannot be encoded (it is then not sent, and only logged here: the caller decides whether
     * that ends the session), or null otherwise, including when the connection is already closed.
     */
    private String sendRe(String re, MessageBody body) {
        try {
            synchronized (writeLock) {
                if (!helloSent || byeSent || connectionClosed) {
                    return null;
                }
                writeLocked(Message.of(newId(), re, body));
            }
        } catch (IOException e) {
            engineLost("cannot write to the engine: " + e);
        } catch (IllegalArgumentException e) {
            System.err.println("[mas] message not sent: " + e.getMessage());
            return String.valueOf(e.getMessage());
        }
        return null;
    }

    /** Must hold writeLock. */
    private void writeLocked(Message message) throws IOException {
        if (out == null) {
            throw new IOException("not connected");
        }
        byte[] bytes = (MessageCodec.encode(message) + "\n").getBytes(UTF_8);
        out.write(bytes);
        out.flush();
    }

    private static String truncate(String text) {
        return text.length() <= MAX_FIELD_CHARS ? text : text.substring(0, MAX_FIELD_CHARS);
    }
}
