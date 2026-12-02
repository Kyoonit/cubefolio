package io.github.kyoonit.mas.bridge;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** What the {@code ready} message reports once the studio world is ready. */
public final class StudioReport {
    public final long items;
    public final long blocks;
    public final long entities;
    /** Language codes as the game writes them ({@code en_us}, or {@code en_US} before 1.11). */
    public final List<String> languages;
    /** Folder name of the studio world. */
    public final String world;
    /** True when this session created the world, false when it opened an existing one. */
    public final boolean created;

    public StudioReport(long items, long blocks, long entities, List<String> languages, String world,
            boolean created) {
        this.items = items;
        this.blocks = blocks;
        this.entities = entities;
        this.languages = Collections.unmodifiableList(new ArrayList<String>(languages));
        this.world = world;
        this.created = created;
    }
}
