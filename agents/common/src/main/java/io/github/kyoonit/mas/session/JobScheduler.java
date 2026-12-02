package io.github.kyoonit.mas.session;

import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.catalog.InventoryBuilder;
import io.github.kyoonit.mas.framing.AutoFraming;
import io.github.kyoonit.mas.imaging.ContentBox;
import io.github.kyoonit.mas.imaging.InconsistentPassesException;
import io.github.kyoonit.mas.imaging.MissingTexture;
import io.github.kyoonit.mas.imaging.PassCompositor;
import io.github.kyoonit.mas.imaging.PixelHash;
import io.github.kyoonit.mas.imaging.PngWriter;
import io.github.kyoonit.mas.imaging.RgbaImage;
import io.github.kyoonit.mas.imaging.Transparency;
import io.github.kyoonit.mas.protocol.CancelBody;
import io.github.kyoonit.mas.protocol.EnumerateBody;
import io.github.kyoonit.mas.protocol.ErrorBody;
import io.github.kyoonit.mas.protocol.FailedBody;
import io.github.kyoonit.mas.protocol.InventoryBody;
import io.github.kyoonit.mas.protocol.InventoryEntry;
import io.github.kyoonit.mas.protocol.MessageBody;
import io.github.kyoonit.mas.protocol.Protocol;
import io.github.kyoonit.mas.protocol.RenderBody;
import io.github.kyoonit.mas.protocol.RenderedBody;
import io.github.kyoonit.mas.studio.Camera;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Enumeration and render jobs of a session (AGENT_PROTOCOL.md, sections 4 and 5; plan of wave 03,
 * 2.5). Three threads meet here:
 *
 * <ul>
 * <li>the agent's reader calls {@link #enumerate}, {@link #render} and {@link #cancel}: they check
 * the request, answer at once when it is refused, otherwise queue it (one FIFO for both);</li>
 * <li>the game's render thread calls {@link #onRenderFrame} once per frame: every call to the
 * {@link RenderBackend} happens there. It only draws, waits for the readbacks and checks the trial
 * renders, within a small time budget per frame;</li>
 * <li>the encoder thread {@code mas-encoder} (daemon, started on the first use) composes the final
 * image from the two passes (D-08), measures it, encodes the PNG, hashes the pixels, writes the file
 * atomically and sends every answer of a queued request, in the order the jobs ran.</li>
 * </ul>
 *
 * <p>A job is outstanding from its acceptance to its answer; {@value Protocol#MAX_OUTSTANDING_JOBS}
 * at most, the next one gets {@code failed queue_full}. The count goes down before the answer is
 * sent, so that the engine may send a new job as soon as it reads one. The {@code re} of
 * {@code rendered} and {@code failed} is the id of the job's {@code render} message; the {@code re}
 * of {@code inventory} and of an {@code error} is the id of the message it answers.
 *
 * <p>Wave 04: {@code render.camera} becomes {@link RenderTarget#camera} (a camera other than
 * {@code default} is {@code invalid_job} for {@code inventory} and {@code blockstate});
 * {@code render.scale.pixelsPerBlock} ({@link RenderBody#fixedPixelsPerBlock}) frames a
 * {@code blockstate} or an {@code entity} at that fixed scale ({@link AutoFraming#fixedScale}) and is
 * {@code invalid_job} for {@code inventory}; an {@code entity} is framed by
 * {@link AutoFraming#portrait}, which keeps its content inside the padding; {@code enumerate.entityVariants} reaches
 * {@link RenderBackend#enumerate(Set, boolean, io.github.kyoonit.mas.protocol.EntityVariantOptions)}.
 *
 * <p>Final passes go to two reused buffer pairs (the render thread draws the next job while the
 * encoder composes the previous one); nothing of a job is kept once its file is written. A failure
 * never produces a file or a substitute image (I-1).
 */
public final class JobScheduler {
    /** Where the scheduler's answers and log lines go: the agent's writer. Never throws. */
    public interface Outbox {
        /** Sends one message answering {@code re}. */
        void send(String re, MessageBody body);

        /** Sends a {@code log} message. */
        void log(String level, String message);
    }

    /** Time limits, shorter in the tests. */
    static final class Limits {
        /** Work done in one {@link #onRenderFrame} call before handing the frame back to the game. */
        final long frameBudgetNanos;
        /** Longest a job may take on the render thread, readbacks included; then {@code game_error}. */
        final long jobTimeoutNanos;

        Limits(long frameBudgetMs, long jobTimeoutMs) {
            this.frameBudgetNanos = TimeUnit.MILLISECONDS.toNanos(frameBudgetMs);
            this.jobTimeoutNanos = TimeUnit.MILLISECONDS.toNanos(jobTimeoutMs);
        }

        static Limits defaults() {
            return new Limits(8, 30000);
        }
    }

    /** Longest {@code detail} (stack trace) of a {@code failed}, in characters. */
    static final int MAX_DETAIL_CHARS = 8000;
    /** Longest {@code message} of a {@code failed}, in characters. */
    static final int MAX_MESSAGE_CHARS = 2000;
    /** Room for the entries of one {@code inventory} line: the line limit less 64 KiB for the envelope. */
    static final int INVENTORY_CHUNK_MAX_BYTES = Protocol.MAX_LINE_BYTES - 64 * 1024;
    /** Enumerations received and not yet answered beyond which the next one is refused. */
    static final int MAX_PENDING_ENUMERATIONS = 4;
    /** Buffer pairs for final passes: one drawn while the encoder composes the other. */
    static final int FINAL_PAIRS = 2;

    private final RenderBackend backend;
    private final SessionFiles files;
    private final Outbox outbox;
    private final Limits limits;

    private final Object lock = new Object();
    /** Jobs and enumerations not yet started, in the order received. Guarded by {@link #lock}. */
    private final ArrayDeque<Task> queue = new ArrayDeque<Task>();
    /** Jobs accepted and not yet answered, by job id. Guarded by {@link #lock}. */
    private final Map<String, Job> outstanding = new LinkedHashMap<String, Job>();
    /** Enumerations received and not yet fully answered. */
    private final AtomicInteger enumerations = new AtomicInteger();
    private final ConcurrentLinkedQueue<PassPair> freePairs = new ConcurrentLinkedQueue<PassPair>();
    private final ExecutorService encoder;

    private volatile boolean ready;
    private volatile boolean closed;
    private volatile String renderingJob;
    private volatile String encodingJob;

    // Render thread only.
    private Job current;
    private final byte[] trialBlack = new byte[AutoFraming.TRIAL_CANVAS * AutoFraming.TRIAL_CANVAS * 4];
    private final byte[] trialWhite = new byte[AutoFraming.TRIAL_CANVAS * AutoFraming.TRIAL_CANVAS * 4];
    private final PassCompositor trialCompositor = new PassCompositor();

    // Encoder thread only.
    private final PassCompositor compositor = new PassCompositor();

    /**
     * @param backend the adapter's render access, or null when it renders nothing (every request is
     *     then answered {@code unsupported})
     * @param outDir the session folder ({@code -Dmas.out}), or null
     */
    public JobScheduler(RenderBackend backend, String outDir, Outbox outbox) {
        this(backend, outDir, outbox, Limits.defaults());
    }

    JobScheduler(RenderBackend backend, String outDir, Outbox outbox, Limits limits) {
        if (outbox == null || limits == null) {
            throw new NullPointerException("outbox and limits are required");
        }
        this.backend = backend;
        this.files = new SessionFiles(outDir);
        this.outbox = outbox;
        this.limits = limits;
        for (int i = 0; i < FINAL_PAIRS; i++) {
            freePairs.add(new PassPair());
        }
        this.encoder = Executors.newSingleThreadExecutor(new ThreadFactory() {
            @Override
            public Thread newThread(Runnable task) {
                Thread thread = new Thread(task, "mas-encoder");
                thread.setDaemon(true);
                return thread;
            }
        });
    }

    // ---- state ------------------------------------------------------------------------------

    /** The studio is ready: requests are accepted from now on. */
    public void setReady() {
        ready = true;
    }

    /** {@code enumerating}, {@code rendering} or {@code idle}, for {@code heartbeat.state}. */
    public String state() {
        if (enumerations.get() > 0) {
            return "enumerating";
        }
        if (renderingJob != null || encodingJob != null) {
            return "rendering";
        }
        synchronized (lock) {
            return outstanding.isEmpty() ? "idle" : "rendering";
        }
    }

    /** The job being worked on, for {@code heartbeat.job}, or null. */
    public String currentJob() {
        if (enumerations.get() > 0) {
            return null;
        }
        String job = renderingJob;
        return job != null ? job : encodingJob;
    }

    /**
     * Ends the scheduler: queued requests are dropped without an answer (the connection is closing),
     * the encoder stops, the job being drawn is abandoned on the next frame. Idempotent.
     */
    public void close() {
        closed = true;
        synchronized (lock) {
            queue.clear();
            outstanding.clear();
        }
        encoder.shutdownNow();
    }

    // ---- reader thread ----------------------------------------------------------------------

    /** An {@code enumerate} message: queued, or refused at once with a non-fatal {@code error}. */
    public void enumerate(String re, EnumerateBody body) {
        if (closed) {
            return;
        }
        if (!ready) {
            outbox.send(re, new ErrorBody("not_ready", "enumerate received before ready", false));
            return;
        }
        if (backend == null) {
            outbox.send(re, new ErrorBody("unsupported", "this adapter has no render backend", false));
            return;
        }
        if (enumerations.incrementAndGet() > MAX_PENDING_ENUMERATIONS) {
            enumerations.decrementAndGet();
            outbox.send(re, new ErrorBody("enumeration_failed",
                    "more than " + MAX_PENDING_ENUMERATIONS + " enumerations are already pending", false));
            return;
        }
        synchronized (lock) {
            queue.add(new Enumeration(re, body));
        }
    }

    /** A {@code render} message: queued, or answered at once with {@code failed}. */
    public void render(String re, RenderBody body) {
        if (closed) {
            return;
        }
        if (!ready) {
            outbox.send(re, failed(body.job, "invalid_job", "render received before ready", null));
            return;
        }
        if (backend == null) {
            outbox.send(re, failed(body.job, "unsupported", "this adapter has no render backend", null));
            return;
        }
        JobFailure refusal = null;
        Path target = null;
        try {
            target = check(body);
        } catch (JobFailure failure) {
            refusal = failure;
        }
        synchronized (lock) {
            if (outstanding.size() >= Protocol.MAX_OUTSTANDING_JOBS) {
                refusal = new JobFailure("queue_full",
                        "more than " + Protocol.MAX_OUTSTANDING_JOBS + " jobs without an answer", null);
            } else if (outstanding.containsKey(body.job)) {
                refusal = new JobFailure("invalid_job", "job " + body.job + " is already pending", null);
            } else if (refusal == null) {
                Job job = new Job(re, body, target);
                outstanding.put(body.job, job);
                queue.add(job);
                return;
            }
        }
        outbox.send(re, failed(body.job, refusal.code, refusal.getMessage(), refusal.detail));
    }

    /** A {@code cancel} message: {@code failed cancelled} for each listed job not yet started. */
    public void cancel(String re, CancelBody body) {
        Set<String> listed = new HashSet<String>(body.jobs);
        List<Job> cancelled = new ArrayList<Job>();
        synchronized (lock) {
            Iterator<Task> tasks = queue.iterator();
            while (tasks.hasNext()) {
                Task task = tasks.next();
                if (task instanceof Job && (body.all || listed.contains(((Job) task).id))) {
                    Job job = (Job) task;
                    tasks.remove();
                    outstanding.remove(job.id);
                    cancelled.add(job);
                }
            }
        }
        for (Job job : cancelled) {
            outbox.send(job.re, failed(job.id, "cancelled", "cancelled before it started", null));
        }
    }

    /** Checks a job's content before queueing it; returns the file it will write. */
    private Path check(RenderBody body) throws JobFailure {
        if (!"matte".equals(body.alpha)) {
            throw new JobFailure("unsupported", "alpha \"" + body.alpha + "\" is not supported by this agent",
                    null);
        }
        if (!"inventory".equals(body.target.render) && body.canvas.size <= 2 * Math.max(body.canvas.padding, 1)) {
            throw new JobFailure("invalid_job",
                    "padding " + body.canvas.padding + " leaves no room in " + body.canvas.size + " px", null);
        }
        Camera camera = camera(body);
        if (camera != Camera.DEFAULT && !"entity".equals(body.target.render)) {
            throw new JobFailure("invalid_job", "camera \"" + body.camera + "\" is for entity portraits only, not "
                    + body.target.render, null);
        }
        if (body.fixedPixelsPerBlock != null) {
            if ("inventory".equals(body.target.render)) {
                throw new JobFailure("invalid_job", "an inventory icon has no fixed scale (scale.pixelsPerBlock)",
                        null);
            }
            try {
                AutoFraming.fixedUnit(body.fixedPixelsPerBlock.doubleValue(), body.canvas.size);
            } catch (IllegalArgumentException e) {
                throw new JobFailure("invalid_job", e.getMessage(), null);
            }
        }
        return files.resolve(body.out);
    }

    /** The camera of a job ({@code render.camera}). */
    private static Camera camera(RenderBody body) throws JobFailure {
        try {
            return Camera.of(body.camera);
        } catch (IllegalArgumentException e) {
            throw new JobFailure("invalid_job", "unknown camera \"" + body.camera + "\"", null);
        }
    }

    // ---- render thread ----------------------------------------------------------------------

    /**
     * The render thread's turn, once per frame: starts, draws and polls jobs, and runs a queued
     * enumeration, until the frame budget is spent or a readback must be awaited. Never throws.
     */
    public void onRenderFrame() {
        try {
            if (closed) {
                Job job = current;
                if (job != null) {
                    abandon(job);
                }
                return;
            }
            long deadline = System.nanoTime() + limits.frameBudgetNanos;
            while (step() && System.nanoTime() - deadline < 0) {
                // next step in the same frame
            }
        } catch (Throwable t) {
            // A defect of the scheduler itself: the job fails, the next frame goes on.
            Job job = current;
            if (job != null) {
                failNow(job, "game_error", "unexpected error while rendering: " + t, trace(t));
            }
        }
    }

    /** One step; true when the next one can follow at once, false when it must wait for a frame. */
    private boolean step() {
        Job job = current;
        if (job == null) {
            Task next;
            synchronized (lock) {
                next = queue.poll();
            }
            if (next == null) {
                return false;
            }
            if (next instanceof Enumeration) {
                runEnumeration((Enumeration) next);
                return false; // it may have taken seconds: give the frame back
            }
            job = (Job) next;
            current = job;
            renderingJob = job.id;
            job.startedNanos = System.nanoTime();
        }
        try {
            if (job.prepared == null) {
                start(job);
                return true;
            }
            if (System.nanoTime() - job.startedNanos > limits.jobTimeoutNanos) {
                throw new JobFailure("game_error", "the job did not finish within "
                        + TimeUnit.NANOSECONDS.toMillis(limits.jobTimeoutNanos) + " ms", null);
            }
            if (job.black == null) {
                return draw(job);
            }
            return poll(job);
        } catch (JobFailure failure) {
            failNow(job, failure.code, failure.getMessage(), failure.detail);
        } catch (RenderFailure failure) {
            String code = Protocol.RENDER_FAILURE_CODES.contains(failure.code) ? failure.code : "game_error";
            String message = failure.getMessage() == null || failure.getMessage().isEmpty() ? failure.code
                    : failure.getMessage();
            if (!code.equals(failure.code)) {
                message = failure.code + ": " + message;
            }
            failNow(job, code, message, failure.getCause() == null ? null : trace(failure.getCause()));
        } catch (InconsistentPassesException e) {
            failNow(job, "game_error", inconsistent(e), null);
        } catch (Throwable t) {
            failNow(job, "game_error", "the game failed while rendering: " + t, trace(t));
        }
        return true;
    }

    private void start(Job job) throws RenderFailure, JobFailure {
        int max = backend.maxCanvas();
        int finalCanvas = job.size * job.supersample;
        if (finalCanvas > max) {
            throw new JobFailure("canvas_too_large", job.size + " x " + job.supersample + " = " + finalCanvas
                    + " px is more than maxCanvas " + max, null);
        }
        if (job.framed && AutoFraming.TRIAL_CANVAS > max) {
            throw new JobFailure("canvas_too_large", "the " + AutoFraming.TRIAL_CANVAS
                    + " px trial is more than maxCanvas " + max, null);
        }
        RenderBackend.Prepared prepared = backend.prepare(job.renderTarget);
        if (prepared == null) {
            throw new JobFailure("game_error", "the adapter prepared nothing for " + job.renderTarget.id, null);
        }
        job.prepared = prepared;
        if (job.framed) {
            Placement initial = prepared.initialPlacement();
            if (initial == null) {
                throw new JobFailure("game_error", "the adapter gave no initial placement for "
                        + job.renderTarget.id, null);
            }
            if ("entity".equals(job.renderTarget.render)) {
                // Portraits keep their content inside the padding (engine check outside_margin).
                job.framing = AutoFraming.portrait(initial, job.size, job.padding, job.fixedPixelsPerBlock);
            } else if (job.fixedPixelsPerBlock == null) {
                job.framing = new AutoFraming(initial, job.size, job.padding);
            } else {
                job.framing = AutoFraming.fixedScale(initial, job.size, job.padding,
                        job.fixedPixelsPerBlock.doubleValue());
            }
            job.trial = true;
            job.canvas = AutoFraming.TRIAL_CANVAS;
            job.placement = initial;
        } else {
            job.trial = false;
            job.canvas = finalCanvas;
            job.placement = Placement.SLOT;
        }
    }

    /** Starts both passes; false when no final buffer pair is free yet (the encoder is behind). */
    private boolean draw(Job job) throws RenderFailure, JobFailure {
        if (!job.trial && job.pair == null) {
            PassPair pair = freePairs.poll();
            if (pair == null) {
                return false;
            }
            pair.ensure(job.canvas * job.canvas * 4);
            job.pair = pair;
        }
        job.blackDone = false;
        job.whiteDone = false;
        job.black = backend.draw(job.prepared, job.placement, job.canvas, RenderBackend.Background.BLACK);
        if (job.black == null) {
            throw new JobFailure("game_error", "the adapter drew no black pass", null);
        }
        job.white = backend.draw(job.prepared, job.placement, job.canvas, RenderBackend.Background.WHITE);
        if (job.white == null) {
            throw new JobFailure("game_error", "the adapter drew no white pass", null);
        }
        return true;
    }

    /** Polls the passes; once both are read, decides the next step. */
    private boolean poll(Job job) throws RenderFailure, JobFailure {
        byte[] black = job.trial ? trialBlack : job.pair.black;
        byte[] white = job.trial ? trialWhite : job.pair.white;
        if (!job.blackDone) {
            job.blackDone = job.black.poll(black);
        }
        if (!job.whiteDone) {
            job.whiteDone = job.white.poll(white);
        }
        if (!job.blackDone || !job.whiteDone) {
            return false;
        }
        closePasses(job);
        if (job.trial) {
            afterTrial(job);
        } else {
            afterFinal(job);
        }
        return true;
    }

    private void afterTrial(Job job) throws JobFailure {
        RgbaImage image = trialCompositor.compose(trialBlack, trialWhite, AutoFraming.TRIAL_CANVAS, 1);
        AutoFraming.Next next = job.framing.afterTrial(ContentBox.of(image), ContentBox.touchesBorder(image));
        switch (next) {
            case TRIAL:
                job.placement = job.framing.placement();
                break;
            case FINAL:
                job.trial = false;
                job.canvas = job.size * job.supersample;
                job.placement = job.framing.placement();
                break;
            case EMPTY:
                throw new JobFailure("empty_render", "nothing visible", job.framing.reason());
            default:
                throw new JobFailure("clipped", "the content does not fit in the image", job.framing.reason());
        }
    }

    private void afterFinal(Job job) throws JobFailure {
        if (job.framed) {
            boolean touches = Transparency.touchesBorder(job.pair.black, job.pair.white, job.size, job.size,
                    job.supersample, false);
            // The content of the final image itself, measured only when the framing must be redone.
            ContentBox box = job.framing.needsFinalBox(touches)
                    ? Transparency.contentBox(job.pair.black, job.pair.white, job.size, job.size, job.supersample,
                            false)
                    : null;
            AutoFraming.Next next = job.framing.afterFinal(box, touches);
            if (next == AutoFraming.Next.FINAL) {
                job.placement = job.framing.placement();
                return; // drawn again into the same pair
            }
            if (next == AutoFraming.Next.CLIPPED) {
                throw new JobFailure("clipped", "the content touches the border of the image",
                        job.framing.reason());
            }
        }
        handOff(job);
    }

    /** The passes are final: the encoder takes the pair, the render thread goes to the next job. */
    private void handOff(Job job) {
        final PassPair pair = job.pair;
        // Released while the job still holds its pair: if release throws, failing the job frees it.
        release(job);
        job.pair = null;
        current = null;
        renderingJob = null;
        final List<String> warnings = new ArrayList<String>();
        if (job.framed && job.framing.retries() > 0) {
            warnings.add("framing_retried");
        }
        final double pixelsPerBlock = job.framed ? job.framing.pixelsPerBlock() : job.size;
        final Job done = job;
        boolean posted = post(new Runnable() {
            @Override
            public void run() {
                encode(done, pair, pixelsPerBlock, warnings);
            }
        });
        if (!posted) {
            freePairs.add(pair);
        }
    }

    /** Fails the job being drawn: frees what it holds, then answers through the encoder (job order). */
    private void failNow(Job job, final String code, final String message, final String detail) {
        abandon(job);
        final Job failedJob = job;
        post(new Runnable() {
            @Override
            public void run() {
                finish(failedJob, failed(failedJob.id, code, message, detail));
            }
        });
    }

    /** Frees the passes, the buffer pair and the prepared target of the job being drawn. */
    private void abandon(Job job) {
        closePasses(job);
        if (job.pair != null) {
            freePairs.add(job.pair);
            job.pair = null;
        }
        release(job);
        if (current == job) {
            current = null;
            renderingJob = null;
        }
    }

    /** Closes both passes, the white one even when closing the black one throws. */
    private void closePasses(Job job) {
        RenderPass black = job.black;
        RenderPass white = job.white;
        job.black = null;
        job.white = null;
        try {
            closeQuietly(job, black);
        } finally {
            closeQuietly(job, white);
        }
    }

    /**
     * RenderPass#close never throws. When a broken adapter does, the session goes on and the engine
     * gets a warning; a VirtualMachineError (out of memory, stack overflow) is thrown on, to the
     * handlers that fail the job.
     */
    private void closeQuietly(Job job, RenderPass pass) {
        if (pass == null) {
            return;
        }
        try {
            pass.close();
        } catch (VirtualMachineError fatal) {
            throw fatal;
        } catch (Throwable t) {
            outbox.log("warn", "job " + job.id + ": the adapter failed to close a render pass: " + describe(t));
        }
    }

    /** Same rule as {@link #closeQuietly} for RenderBackend#release, which never throws either. */
    private void release(Job job) {
        RenderBackend.Prepared prepared = job.prepared;
        if (prepared == null || job.released) {
            return;
        }
        job.released = true;
        try {
            backend.release(prepared);
        } catch (VirtualMachineError fatal) {
            throw fatal;
        } catch (Throwable t) {
            outbox.log("warn", "job " + job.id + ": the adapter failed to release its prepared target: "
                    + describe(t));
        }
    }

    private void runEnumeration(final Enumeration request) {
        final List<RawEntry> raw;
        try {
            List<RawEntry> listed = backend.enumerate(new LinkedHashSet<String>(request.body.kinds),
                    request.body.includeVariants, request.body.entityVariants);
            if (listed == null) {
                throw new RenderFailure("game_error", "the adapter listed nothing (null)");
            }
            raw = new ArrayList<RawEntry>(listed);
        } catch (Throwable t) {
            final String message = "the enumeration failed: " + describe(t) + "\n" + trace(t);
            boolean posted = post(new Runnable() {
                @Override
                public void run() {
                    enumerations.decrementAndGet();
                    outbox.send(request.re, new ErrorBody("enumeration_failed", cut(message, MAX_DETAIL_CHARS),
                            false));
                }
            });
            if (!posted) {
                enumerations.decrementAndGet();
            }
            return;
        }
        boolean posted = post(new Runnable() {
            @Override
            public void run() {
                sendInventory(request, raw);
            }
        });
        if (!posted) {
            enumerations.decrementAndGet();
        }
    }

    // ---- encoder thread ---------------------------------------------------------------------

    private void encode(Job job, PassPair pair, double pixelsPerBlock, List<String> warnings) {
        if (closed) {
            freePairs.add(pair);
            return;
        }
        encodingJob = job.id;
        MessageBody answer;
        try {
            RgbaImage image;
            try {
                image = compositor.compose(pair.black, pair.white, job.size, job.supersample);
            } finally {
                freePairs.add(pair);
            }
            ContentBox box = ContentBox.of(image);
            if (box == null) {
                throw new JobFailure("empty_render", "nothing visible in the final render", null);
            }
            Set<String> found = new HashSet<String>(warnings);
            if (!job.framed && ContentBox.touchesBorder(image)) {
                found.add("touches_border");
            }
            double missing = MissingTexture.ratio(image);
            if (missing > MissingTexture.LIMIT) {
                found.add("missing_texture");
            }
            List<String> ordered = new ArrayList<String>();
            for (String warning : Protocol.RENDER_WARNINGS) {
                if (found.contains(warning)) {
                    ordered.add(warning);
                }
            }
            byte[] png = PngWriter.write(image);
            String hash = PixelHash.of(image);
            files.write(job.target, png);
            long durationMs = Math.max(0L, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - job.startedNanos));
            answer = new RenderedBody(job.id, job.out, job.size, job.size, box.x(), box.y(), box.width(),
                    box.height(), hash, pixelsPerBlock, durationMs, ordered);
        } catch (JobFailure failure) {
            answer = failed(job.id, failure.code, failure.getMessage(), failure.detail);
        } catch (InconsistentPassesException e) {
            answer = failed(job.id, "game_error", inconsistent(e), null);
        } catch (Throwable t) {
            answer = failed(job.id, "game_error", "the image could not be produced: " + t, trace(t));
        }
        encodingJob = null; // before the answer: the engine may read a heartbeat right after it
        finish(job, answer);
    }

    /** The job's one answer: it stops being outstanding, then the answer goes out. */
    private void finish(Job job, MessageBody answer) {
        synchronized (lock) {
            if (outstanding.remove(job.id) == null) {
                return; // closed meanwhile
            }
        }
        outbox.send(job.re, answer);
    }

    /** Builds and sends the chunks; the enumeration stops counting just before its last message. */
    private void sendInventory(Enumeration request, List<RawEntry> raw) {
        if (closed) {
            enumerations.decrementAndGet();
            return;
        }
        List<List<InventoryEntry>> chunks;
        try {
            chunks = chunks(InventoryBuilder.build(raw), Protocol.INVENTORY_CHUNK_MAX_ENTRIES,
                    INVENTORY_CHUNK_MAX_BYTES);
        } catch (Throwable t) {
            enumerations.decrementAndGet();
            outbox.send(request.re, new ErrorBody("enumeration_failed",
                    cut("the entries are not valid: " + describe(t) + "\n" + trace(t), MAX_DETAIL_CHARS), false));
            return;
        }
        int last = chunks.size() - 1;
        for (int i = 0; i < last; i++) {
            outbox.send(request.re, new InventoryBody(chunks.get(i), i, false));
        }
        enumerations.decrementAndGet();
        outbox.send(request.re, new InventoryBody(chunks.get(last), last, true));
    }

    /**
     * Splits the entries into {@code inventory} chunks of at most {@code maxEntries} entries whose
     * encoded entries, with their commas, take at most {@code maxBytes} bytes. One empty chunk when
     * there is nothing.
     *
     * @throws IllegalArgumentException when one entry alone is larger than {@code maxBytes}
     */
    static List<List<InventoryEntry>> chunks(List<InventoryEntry> entries, int maxEntries, int maxBytes) {
        List<List<InventoryEntry>> chunks = new ArrayList<List<InventoryEntry>>();
        List<InventoryEntry> chunk = new ArrayList<InventoryEntry>();
        long bytes = 0;
        for (InventoryEntry entry : entries) {
            int length = InventoryBody.encodedLength(entry);
            if (length > maxBytes) {
                throw new IllegalArgumentException(entry.kind + " " + entry.id + " takes " + length
                        + " bytes, more than an inventory line holds (" + maxBytes + ")");
            }
            if (!chunk.isEmpty() && (chunk.size() >= maxEntries || bytes + 1 + length > maxBytes)) {
                chunks.add(chunk);
                chunk = new ArrayList<InventoryEntry>();
                bytes = 0;
            }
            bytes += (chunk.isEmpty() ? 0 : 1) + length;
            chunk.add(entry);
        }
        if (!chunk.isEmpty() || chunks.isEmpty()) {
            chunks.add(chunk);
        }
        return chunks;
    }

    // ---- helpers ----------------------------------------------------------------------------

    /** Runs on the encoder thread; false once the scheduler is closed. */
    private boolean post(Runnable task) {
        try {
            encoder.execute(task);
            return true;
        } catch (RejectedExecutionException e) {
            return false;
        }
    }

    private static FailedBody failed(String job, String code, String message, String detail) {
        String text = message == null || message.isEmpty() ? code : message;
        return new FailedBody(job, code, cut(text, MAX_MESSAGE_CHARS), detail == null ? null
                : cut(detail, MAX_DETAIL_CHARS));
    }

    private static String inconsistent(InconsistentPassesException e) {
        return "the black and white passes are not the same scene (" + e.count()
                + " sub-pixels, the first at " + e.firstX() + ", " + e.firstY() + ")";
    }

    private static String describe(Throwable t) {
        if (t instanceof RenderFailure) {
            return ((RenderFailure) t).code + ": " + t.getMessage();
        }
        return String.valueOf(t);
    }

    /** The stack trace of {@code t}, cut to {@link #MAX_DETAIL_CHARS}. */
    static String trace(Throwable t) {
        StringWriter text = new StringWriter();
        PrintWriter writer = new PrintWriter(text);
        t.printStackTrace(writer);
        writer.flush();
        return cut(text.toString(), MAX_DETAIL_CHARS);
    }

    static String cut(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max);
    }

    // ---- tasks ------------------------------------------------------------------------------

    private abstract static class Task {
        /** Id of the message this task answers. */
        final String re;

        Task(String re) {
            this.re = re;
        }
    }

    private static final class Enumeration extends Task {
        final EnumerateBody body;

        Enumeration(String re, EnumerateBody body) {
            super(re);
            this.body = body;
        }
    }

    /** One render job; its mutable fields belong to the render thread. */
    private static final class Job extends Task {
        final String id;
        final String out;
        final Path target;
        final RenderTarget renderTarget;
        final boolean framed;
        final int size;
        final int supersample;
        final int padding;
        /** {@code render.scale.pixelsPerBlock}, or null: fitted. */
        final Double fixedPixelsPerBlock;

        long startedNanos;
        RenderBackend.Prepared prepared;
        boolean released;
        AutoFraming framing;
        boolean trial;
        int canvas;
        Placement placement;
        RenderPass black;
        RenderPass white;
        boolean blackDone;
        boolean whiteDone;
        PassPair pair;

        /** {@code body} passed {@link JobScheduler#check}: its camera is known. */
        Job(String re, RenderBody body, Path target) {
            super(re);
            this.id = body.job;
            this.out = body.out;
            this.target = target;
            this.renderTarget = new RenderTarget(body.target.render, body.target.id, body.target.variant,
                    body.target.data, body.glint, Camera.of(body.camera));
            this.framed = !"inventory".equals(body.target.render);
            this.size = body.canvas.size;
            this.supersample = body.canvas.supersample;
            this.padding = body.canvas.padding;
            this.fixedPixelsPerBlock = body.fixedPixelsPerBlock;
        }
    }

    /** Reused buffers of one pair of final passes, grown to the largest canvas met. */
    private static final class PassPair {
        byte[] black = new byte[0];
        byte[] white = new byte[0];

        void ensure(int bytes) {
            if (black.length < bytes) {
                black = new byte[bytes];
                white = new byte[bytes];
            }
        }
    }
}
