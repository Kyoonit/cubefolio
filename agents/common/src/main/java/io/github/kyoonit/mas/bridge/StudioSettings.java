package io.github.kyoonit.mas.bridge;

/** Settings of the studio world, from the engine's {@code welcome}. */
public final class StudioSettings {
    /** Game language, for example {@code en_us}. */
    public final String language;
    /** Time of day frozen in the studio world, in ticks, in [0, 24000). */
    public final long frozenTime;

    public StudioSettings(String language, long frozenTime) {
        this.language = language;
        this.frozenTime = frozenTime;
    }
}
