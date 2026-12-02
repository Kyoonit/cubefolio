package io.github.kyoonit.mas.framing;

import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.imaging.ContentBox;

/**
 * Automatic framing of a block view or an entity portrait by measuring pixels (RENDERING_GUIDE.md,
 * section 9; plan of wave 03, 2.5). Pure: it decides, the job scheduler draws. One instance per job.
 *
 * <p>Model, the same in every family ({@link Placement}): canvas position as a fraction of the side,
 * from the centre (x to the right, y downwards) = offset + unit × model position.
 *
 * <ol>
 * <li><b>Trial</b> at {@value #TRIAL_CANVAS} px without supersampling, from the adapter's
 * {@code initialPlacement()}. Nothing visible: {@link Next#EMPTY}. Content on the border: unit and
 * offset × {@value #TRIAL_SHRINK} (about the canvas centre, so that what was visible stays visible),
 * new trial, at most {@value #MAX_TRIAL_SHRINKS} times, then {@link Next#CLIPPED}.</li>
 * <li><b>Framing</b> ({@link #frame}): from the content box of the trial, the unit that makes its
 * longer side fill {@code size − 2 × max(padding, 1)} pixels of the final image, and the offset that
 * puts its centre on the canvas centre; proportions kept. The margin is at least one pixel so that
 * framed content never touches the border by construction (the engine's {@code clipped} check).</li>
 * <li><b>Refinement</b> (addition to the guide): a content box under {@value #REFINE_BELOW} px on its
 * longer side is measured too coarsely at 128 px; one more trial at the new framing measures it
 * again, at most {@value #MAX_REFINEMENTS} times.</li>
 * <li><b>Final</b> render at {@code size × supersample}. Content on the border: the content box is
 * measured on that final image itself, each side where it touches the border is pushed out by
 * {@value #REFRAME_REACH} × the box's extent on that axis (what lies beyond is unknown), and the
 * framing is computed again from that box ({@link #reframe}), at most {@value #MAX_REFRAMES} times,
 * then {@link Next#CLIPPED}: no file. The first render that fits after such a reframe is loose by
 * construction: it is framed once more, tightly, from its own content box; if that tight render
 * touches the border again, the loose framing that fitted is drawn again and kept. Any of these
 * redone finals makes the job warn {@code framing_retried}.</li>
 * </ol>
 *
 * <p><b>Fixed scale</b> ({@link #fixedScale}, {@code render.scale.pixelsPerBlock}, wave 04,
 * {@code entityScale: "shared"}): the same steps, but the unit is never computed from the content. It
 * is {@code pixelsPerBlock / size} from the first final render on ({@link Placement#unit} is the share
 * of the side one block takes), and only the offset follows the content box ({@link #centre}): the
 * trials, their reductions and their refinements (a refinement trial is drawn at the fitted framing,
 * only to measure the content's centre more finely) serve to find the centre of the content; a final
 * render that touches one border is moved away from it by all the free room on the other side
 * ({@link #recentre}), within the same budget of {@value #MAX_REFRAMES} reframes, then centred
 * exactly on its own content box (the tightening above, offset only); content that touches two opposite borders
 * of a final render is larger than the image at that scale: {@link Next#CLIPPED} at once.
 * {@link #pixelsPerBlock} is then exactly the requested value.
 *
 * <p>Why the final may see more than the trial: at the final scale the game draws details the trial
 * cannot show, below one trial pixel. In Minecraft 1.8 at several hundred canvas pixels per texel,
 * the last pixel rows along the far edge of a quad (u or v at its maximum) take the texel just
 * outside the quad's UV rectangle, because the GPU addresses textures with a limited sub-texel
 * precision; a stem whose next texel row is opaque where the last row of its UV rectangle is
 * transparent gets a one-pixel line, as wide as a texel, that the trial never saw (wave 03).
 */
public final class AutoFraming {
    /** Side of the trial render, in pixels (supersampling 1). */
    public static final int TRIAL_CANVAS = 128;
    public static final float TRIAL_SHRINK = 0.5F;
    public static final int MAX_TRIAL_SHRINKS = 4;
    /** How far beyond a touched border a reframe looks, in multiples of the content's extent. */
    public static final double REFRAME_REACH = 1.0;
    /** Reframes after a final render whose content touches the border. */
    public static final int MAX_REFRAMES = 2;
    public static final int REFINE_BELOW = 32;
    public static final int MAX_REFINEMENTS = 2;
    /** Pixels a portrait's content may reach into its padding (engine: {@code MARGIN_TOLERANCE}). */
    public static final int MARGIN_TOLERANCE = 1;

    /** What the scheduler does next. */
    public enum Next {
        /** Draw a trial at {@link #TRIAL_CANVAS} with {@link #placement()}. */
        TRIAL,
        /** Draw the final image at {@code size × supersample} with {@link #placement()}. */
        FINAL,
        /** The final image is framed: encode it. */
        ACCEPT,
        /** Nothing visible: {@code failed empty_render}. */
        EMPTY,
        /** Never fitted: {@code failed clipped}, see {@link #reason()}. */
        CLIPPED
    }

    /** Where the final renders stand. */
    private enum Stage {
        /** The final render framed from the trial. */
        FRAMED,
        /** A final render framed from the content of a final that touched the border: loose. */
        REFRAMED,
        /** The loose render framed tightly. */
        TIGHTENED,
        /** The loose framing drawn again after the tight one touched the border. */
        REVERTED,
        /** A portrait framed again from a final whose content crossed into the padding. */
        MARGIN
    }

    private final int size;
    private final int padding;
    private final float fill;
    /** Requested final pixels per block, or null: the content is fitted. */
    private final Double fixedPixelsPerBlock;
    /** {@code fixedPixelsPerBlock / size}, or 0 when fitted. */
    private final float fixedUnit;
    /** An entity portrait ({@link #portrait}): its content must stay inside the padding. */
    private final boolean keepInsideMargin;
    private Placement placement;
    private int trialShrinks;
    private int refinements;
    private Stage stage = Stage.FRAMED;
    private int reframes;
    private int retries;
    /** The loose framing that fitted, kept while its tight version is tried. */
    private Placement fitted;
    private String reason;

    /**
     * Fits the content to the image.
     *
     * @param initial the adapter's {@code initialPlacement()}
     * @param size side of the final image, in pixels
     * @param padding margin around the content, in final pixels
     */
    public AutoFraming(Placement initial, int size, int padding) {
        this(initial, size, padding, null, false);
    }

    private AutoFraming(Placement initial, int size, int padding, Double fixedPixelsPerBlock,
            boolean keepInsideMargin) {
        if (initial == null) {
            throw new NullPointerException("initial placement");
        }
        this.placement = initial;
        this.size = size;
        this.padding = padding;
        this.fill = fill(size, padding);
        this.fixedPixelsPerBlock = fixedPixelsPerBlock;
        this.fixedUnit = fixedPixelsPerBlock == null ? 0.0F : fixedUnit(fixedPixelsPerBlock.doubleValue(), size);
        this.keepInsideMargin = keepInsideMargin;
    }

    /**
     * Keeps a fixed scale and centres the content (class comment, <b>Fixed scale</b>).
     *
     * @param pixelsPerBlock final pixels per block, greater than 0
     * @throws IllegalArgumentException when {@code pixelsPerBlock} is not a positive finite number
     */
    public static AutoFraming fixedScale(Placement initial, int size, int padding, double pixelsPerBlock) {
        return new AutoFraming(initial, size, padding, Double.valueOf(pixelsPerBlock), false);
    }

    /**
     * The framing of an entity portrait, whose content must stay inside the padding (the engine's
     * {@code outside_margin} check, entities only). Block views keep the plain framing.
     *
     * <ul>
     * <li>Fitted: the final placement is computed from the trial box grown by one trial pixel on each
     * side ({@link #expanded}), so that pixel-centre rasterization never makes it too large; a final
     * that does not touch the border but whose content {@link #crossesMargin} is framed once more from
     * its own box ({@link #frame}), within the {@value #MAX_REFRAMES} reframes.</li>
     * <li>Fixed scale ({@code pixelsPerBlock} not null): the unit is kept; such a final is only
     * recentred once ({@link #centre}); if it still crosses the margin it is accepted and the engine
     * reports it.</li>
     * </ul>
     *
     * @param fixedPixelsPerBlock final pixels per block, or null to fit the content
     */
    public static AutoFraming portrait(Placement initial, int size, int padding, Double fixedPixelsPerBlock) {
        return new AutoFraming(initial, size, padding, fixedPixelsPerBlock, true);
    }

    /**
     * The {@link Placement#unit} of a fixed scale: {@code pixelsPerBlock / size}.
     *
     * @throws IllegalArgumentException when it is not a valid unit
     */
    public static float fixedUnit(double pixelsPerBlock, int size) {
        float unit = (float) (pixelsPerBlock / size);
        if (!(pixelsPerBlock > 0.0) || Double.isInfinite(pixelsPerBlock) || !(unit > 0.0F) || Float.isInfinite(unit)) {
            throw new IllegalArgumentException("invalid fixed scale " + pixelsPerBlock + " px per block in " + size
                    + " px");
        }
        return unit;
    }

    /** Whether the unit is fixed ({@link #fixedScale}). */
    public boolean isFixedScale() {
        return fixedPixelsPerBlock != null;
    }

    /** The placement of the next render. */
    public Placement placement() {
        return placement;
    }

    /** Final renders redone after one touched the border (reframes, tightening, return to the loose framing). */
    public int retries() {
        return retries;
    }

    /** Why the job failed ({@link Next#CLIPPED} or {@link Next#EMPTY}), or null. */
    public String reason() {
        return reason;
    }

    /**
     * Final pixels per block of the current placement ({@code rendered.scale.pixelsPerBlock}): with a
     * fixed scale, exactly the requested value.
     */
    public double pixelsPerBlock() {
        if (fixedPixelsPerBlock != null) {
            return fixedPixelsPerBlock.doubleValue();
        }
        return (double) placement.unit * size;
    }

    /**
     * After a trial render.
     *
     * @param box content box of the trial, null when nothing is visible
     * @param touchesBorder whether content lies on the trial's outer row or column
     */
    public Next afterTrial(ContentBox box, boolean touchesBorder) {
        if (box == null) {
            reason = "nothing visible in the trial render at " + placement;
            return Next.EMPTY;
        }
        if (touchesBorder) {
            if (trialShrinks >= MAX_TRIAL_SHRINKS) {
                reason = "the trial render still touches the border after " + MAX_TRIAL_SHRINKS + " reductions, at "
                        + placement;
                return Next.CLIPPED;
            }
            trialShrinks++;
            placement = scaled(placement, TRIAL_SHRINK);
            return Next.TRIAL;
        }
        boolean refine = Math.max(box.width(), box.height()) < REFINE_BELOW && refinements < MAX_REFINEMENTS;
        if (fixedPixelsPerBlock != null && !refine) {
            placement = centre(placement, box, TRIAL_CANVAS, fixedUnit);
            return Next.FINAL;
        }
        // Fitted framing; with a fixed scale, only for a finer measure in the next trial. A portrait
        // frames a box one trial pixel larger on each side: never too large for its margin.
        placement = frame(placement, keepInsideMargin ? expanded(box, TRIAL_CANVAS) : box, TRIAL_CANVAS, fill);
        if (refine) {
            refinements++;
            return Next.TRIAL;
        }
        return Next.FINAL;
    }

    /**
     * Whether {@link #afterFinal} needs the content box of the final image just drawn: when it touches
     * the border, and after a reframe (to tighten it). Measuring is skipped otherwise.
     */
    public boolean needsFinalBox(boolean touchesBorder) {
        return touchesBorder || stage == Stage.REFRAMED || keepInsideMargin && stage == Stage.FRAMED;
    }

    /**
     * After a final render.
     *
     * @param box content box of the final image in output pixels ({@code size} px per side), null when
     *        nothing is visible or when {@link #needsFinalBox} said it was not needed
     * @param touchesBorder whether its content lies on the outer row or column
     */
    public Next afterFinal(ContentBox box, boolean touchesBorder) {
        switch (stage) {
            case TIGHTENED:
                if (!touchesBorder) {
                    return Next.ACCEPT;
                }
                // The tight framing shows something the loose one did not: keep the loose one.
                stage = Stage.REVERTED;
                retries++;
                placement = fitted;
                return Next.FINAL;
            case REVERTED:
                if (!touchesBorder) {
                    return Next.ACCEPT;
                }
                reason = "the framing that fitted touches the border when drawn again, at " + placement;
                return Next.CLIPPED;
            case MARGIN:
                if (!touchesBorder) {
                    return Next.ACCEPT; // framed once for the margin: what remains, the engine reports
                }
                break;
            default:
                break;
        }
        if (!touchesBorder) {
            if (stage == Stage.REFRAMED && box != null) {
                Placement tight = fixedPixelsPerBlock != null ? centre(placement, box, size, fixedUnit)
                        : frame(placement, box, size, fill);
                if (!same(tight, placement)) {
                    fitted = placement;
                    placement = tight;
                    stage = Stage.TIGHTENED;
                    retries++;
                    return Next.FINAL;
                }
            }
            if (keepInsideMargin && stage == Stage.FRAMED && box != null && reframes < MAX_REFRAMES
                    && crossesMargin(box, size, padding)) {
                Placement inside = fixedPixelsPerBlock != null ? centre(placement, box, size, fixedUnit)
                        : frame(placement, box, size, fill);
                if (!same(inside, placement)) {
                    reframes++;
                    retries++;
                    stage = Stage.MARGIN;
                    placement = inside;
                    return Next.FINAL;
                }
            }
            return Next.ACCEPT;
        }
        if (box == null) {
            throw new IllegalArgumentException("a final render that touches the border has a content box");
        }
        if (fixedPixelsPerBlock != null && spansTheImage(box, size)) {
            reason = "at " + fixedPixelsPerBlock + " px per block the content (" + box.width() + " x " + box.height()
                    + " px seen) reaches two opposite borders of the " + size + " px image, at " + placement;
            return Next.CLIPPED;
        }
        if (reframes >= MAX_REFRAMES) {
            reason = "the content still touches the border after " + MAX_REFRAMES
                    + " reframes measured on the final image, at " + placement;
            return Next.CLIPPED;
        }
        reframes++;
        retries++;
        stage = Stage.REFRAMED;
        placement = fixedPixelsPerBlock != null ? recentre(placement, box, size) : reframe(placement, box, size, fill);
        return Next.FINAL;
    }

    /**
     * {@code box}, measured on a render of {@code canvas} pixels, grown by one pixel on each side and
     * clamped to the canvas: pixel-centre rasterization can leave up to one pixel of content unseen on
     * each side of a trial.
     */
    public static ContentBox expanded(ContentBox box, int canvas) {
        int left = Math.max(0, box.x() - 1);
        int top = Math.max(0, box.y() - 1);
        int right = Math.min(canvas, box.x() + box.width() + 1);
        int bottom = Math.min(canvas, box.y() + box.height() + 1);
        return new ContentBox(left, top, right - left, bottom - top);
    }

    /**
     * Whether {@code box} reaches more than {@value #MARGIN_TOLERANCE} px into the {@code padding} of an
     * image of {@code size} pixels: the engine's {@code outside_margin} check
     * ({@code packages/core/src/session/qualityChecks.ts}).
     */
    public static boolean crossesMargin(ContentBox box, int size, int padding) {
        int inner = padding - MARGIN_TOLERANCE;
        int outer = size - padding + MARGIN_TOLERANCE;
        return box.x() < inner || box.y() < inner || box.x() + box.width() > outer || box.y() + box.height() > outer;
    }

    /** Whether a box reaches both the left and the right border, or both the top and the bottom one. */
    private static boolean spansTheImage(ContentBox box, int canvas) {
        boolean wide = box.x() <= 0 && box.x() + box.width() >= canvas;
        boolean tall = box.y() <= 0 && box.y() + box.height() >= canvas;
        return wide || tall;
    }

    /**
     * The placement that brings back into view the content of a final render that touches the
     * border: its box, measured on that render ({@code canvas} px per side), pushed out by
     * {@value #REFRAME_REACH} × its extent on each side where it touches the border, framed as
     * {@link #frame} does.
     */
    public static Placement reframe(Placement drawn, ContentBox box, int canvas, float fill) {
        double[] pushed = pushedOut(box, canvas);
        return frame(drawn, pushed[0], pushed[1], pushed[2], pushed[3], canvas, fill);
    }

    /**
     * {@link #reframe} at a fixed unit, which stays that of {@code drawn}: on each axis where the box,
     * measured on that render ({@code canvas} px per side), touches one border, the content moves away
     * from it by all the free room on the other side but one pixel (what lies beyond the border is
     * unknown, so it gets all the room there is); on an axis where it touches no border, it is
     * centred. A box that touches two opposite borders cannot be helped (the caller fails the job).
     */
    public static Placement recentre(Placement drawn, ContentBox box, int canvas) {
        double dx = shift(box.x(), box.width(), canvas);
        double dy = shift(box.y(), box.height(), canvas);
        return new Placement(drawn.unit, (float) (drawn.offsetX + dx / canvas), (float) (drawn.offsetY + dy / canvas));
    }

    /** The move along one axis, in canvas pixels, of {@link #recentre}. */
    private static double shift(int start, int extent, int canvas) {
        int end = start + extent;
        if (start <= 0 && end < canvas) {
            return Math.max(0, canvas - end - 1);
        }
        if (end >= canvas && start > 0) {
            return -Math.max(0, start - 1);
        }
        if (start > 0 && end < canvas) {
            return canvas / 2.0 - (start + extent / 2.0);
        }
        return 0.0;
    }

    /** {@code x, y, width, height} of the box pushed out on each side where it touches the border. */
    private static double[] pushedOut(ContentBox box, int canvas) {
        double left = box.x();
        double top = box.y();
        double right = box.x() + box.width();
        double bottom = box.y() + box.height();
        double reachX = REFRAME_REACH * box.width();
        double reachY = REFRAME_REACH * box.height();
        if (box.x() <= 0) {
            left -= reachX;
        }
        if (right >= canvas) {
            right += reachX;
        }
        if (box.y() <= 0) {
            top -= reachY;
        }
        if (bottom >= canvas) {
            bottom += reachY;
        }
        return new double[] {left, top, right - left, bottom - top};
    }

    /** Share of the side the content's longer side fills: {@code (size − 2 × max(padding, 1)) / size}. */
    public static float fill(int size, int padding) {
        int margin = Math.max(padding, 1);
        if (size <= 2 * margin) {
            throw new IllegalArgumentException("padding " + padding + " leaves no room in " + size + " px");
        }
        return (float) (size - 2 * margin) / size;
    }

    /**
     * The placement that makes {@code box}, measured on a render of {@code canvas} pixels drawn with
     * {@code drawn}, fill {@code fill} of the side with its longer side, centred.
     */
    public static Placement frame(Placement drawn, ContentBox box, int canvas, float fill) {
        return frame(drawn, box.x(), box.y(), box.width(), box.height(), canvas, fill);
    }

    /**
     * The placement of the fixed {@code unit} that puts the centre of {@code box}, measured on a render
     * of {@code canvas} pixels drawn with {@code drawn}, on the canvas centre (fixed scale).
     */
    public static Placement centre(Placement drawn, ContentBox box, int canvas, float unit) {
        return centre(drawn, box.x(), box.y(), box.width(), box.height(), canvas, unit);
    }

    private static Placement frame(Placement drawn, double x, double y, double width, double height, int canvas,
            float fill) {
        // The content's longer side in model units.
        double extent = Math.max(width, height) / canvas / drawn.unit;
        return centre(drawn, x, y, width, height, canvas, fill / extent);
    }

    private static Placement centre(Placement drawn, double x, double y, double width, double height, int canvas,
            double unit) {
        double cx = (x + width / 2.0) / canvas - 0.5;
        double cy = (y + height / 2.0) / canvas - 0.5;
        // Model position of the content centre.
        double qx = (cx - drawn.offsetX) / drawn.unit;
        double qy = (cy - drawn.offsetY) / drawn.unit;
        return new Placement((float) unit, (float) (-unit * qx), (float) (-unit * qy));
    }

    /** Whether two placements draw the same image to within half a final pixel. */
    private boolean same(Placement a, Placement b) {
        double half = 0.5 / size;
        return Math.abs(a.offsetX - b.offsetX) <= half && Math.abs(a.offsetY - b.offsetY) <= half
                && Math.abs(a.unit - b.unit) / b.unit * fill <= half;
    }

    /** {@code p} scaled by {@code factor} about the canvas centre (unit and offset alike). */
    public static Placement scaled(Placement p, float factor) {
        return new Placement(p.unit * factor, p.offsetX * factor, p.offsetY * factor);
    }
}
