package io.github.kyoonit.mas.studio;

import io.github.kyoonit.mas.protocol.Protocol;

/**
 * Camera presets of an entity portrait (RENDERING_GUIDE.md, section 8; wave 04, section 6.3). The
 * same angles in every family: the adapter turns them into its own transform.
 *
 * <ul>
 * <li>{@link #yawDegrees}: rotation of the entity about the vertical axis. 0: the entity faces the
 * viewer; positive: its face turns toward the viewer's right (90: profile, the entity looks to the
 * viewer's right and shows its right flank; 180: seen from the back).</li>
 * <li>{@link #pitchDegrees}: elevation of the view. 0: at the height of the entity; positive: seen
 * from above, the camera looking down.</li>
 * </ul>
 *
 * Projection is orthographic: neither angle changes the size of the entity, only its silhouette.
 */
public enum Camera {
    /** Three-quarter portrait: turned 30° toward the viewer's right, seen from 15° above. */
    DEFAULT("default", 30.0F, 15.0F),
    /** From the front, at height. */
    FRONT("front", 0.0F, 0.0F),
    /** In profile, at height: the entity looks to the viewer's right. */
    SIDE("side", 90.0F, 0.0F),
    /** From the back, at height. */
    BACK("back", 180.0F, 0.0F);

    /** The preset's name in {@code render.camera} ({@link Protocol#CAMERA_PRESETS}). */
    public final String preset;
    public final float yawDegrees;
    public final float pitchDegrees;

    Camera(String preset, float yawDegrees, float pitchDegrees) {
        this.preset = preset;
        this.yawDegrees = yawDegrees;
        this.pitchDegrees = pitchDegrees;
    }

    /**
     * The camera of a preset name.
     *
     * @throws IllegalArgumentException for a name outside {@link Protocol#CAMERA_PRESETS}
     */
    public static Camera of(String preset) {
        for (Camera camera : values()) {
            if (camera.preset.equals(preset)) {
                return camera;
            }
        }
        throw new IllegalArgumentException("unknown camera preset " + preset);
    }
}
