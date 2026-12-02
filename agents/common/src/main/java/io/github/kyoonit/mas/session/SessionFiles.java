package io.github.kyoonit.mas.session;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.regex.Pattern;

/**
 * The session folder ({@code -Dmas.out}) and the files the agent writes in it (AGENT_PROTOCOL.md,
 * section 5.2): a path that leaves the folder is refused ({@code invalid_job}, no file), and a PNG
 * is written to a temporary file of the same directory, then renamed: never a partial PNG under
 * its final name.
 */
final class SessionFiles {
    /** Names Windows reserves for devices, whatever the extension ({@code nul.png} is the device). */
    private static final Pattern RESERVED = Pattern.compile("(con|prn|aux|nul|com[0-9]|lpt[0-9])(\\..*)?");

    /** Absolute and normalised, or null when the agent has no session folder. */
    private final Path base;

    SessionFiles(String outDir) {
        Path resolved = null;
        if (outDir != null && !outDir.isEmpty()) {
            try {
                resolved = Paths.get(outDir).toAbsolutePath().normalize();
            } catch (InvalidPathException e) {
                resolved = null;
            }
        }
        this.base = resolved;
    }

    /**
     * Where {@code out} lands, checked by its text only (the directories may not exist yet).
     *
     * @throws JobFailure {@code invalid_job} for a path that leaves the folder or names a device,
     *     {@code io_error} when the agent has no session folder
     */
    Path resolve(String out) throws JobFailure {
        if (base == null) {
            throw new JobFailure("io_error", "the agent has no session folder (-Dmas.out)", null);
        }
        for (String segment : out.split("/", -1)) {
            if (segment.isEmpty() || segment.startsWith(".") || segment.endsWith(".")
                    || RESERVED.matcher(segment).matches()) {
                throw new JobFailure("invalid_job", "unusable segment \"" + segment + "\" in out \"" + out + "\"",
                        null);
            }
        }
        Path target;
        try {
            target = base.resolve(out).normalize();
        } catch (InvalidPathException e) {
            throw new JobFailure("invalid_job", "out \"" + out + "\" is not a valid path: " + e.getMessage(), null);
        }
        if (!target.startsWith(base) || target.equals(base) || target.getParent() == null) {
            throw new JobFailure("invalid_job", "out \"" + out + "\" leaves the session folder", null);
        }
        return target;
    }

    /**
     * Writes {@code bytes} to {@code target} (from {@link #resolve}) through a temporary file of the
     * same directory and an atomic rename. The directories are created; once they exist, their real
     * path (links followed) must still lie in the session folder.
     *
     * @throws JobFailure {@code invalid_job} when a link leads out of the folder, {@code io_error}
     *     when writing or renaming fails (the temporary file is then removed)
     */
    void write(Path target, byte[] bytes) throws JobFailure {
        Path parent = target.getParent();
        try {
            Files.createDirectories(parent);
            Path realBase = base.toRealPath();
            if (!parent.toRealPath().startsWith(realBase)) {
                throw new JobFailure("invalid_job", "the folder of " + target + " leads out of the session folder",
                        null);
            }
        } catch (IOException e) {
            throw new JobFailure("io_error", "cannot create the folder of " + target + ": " + e, null);
        }
        Path temporary = null;
        try {
            temporary = Files.createTempFile(parent, ".mas-", ".tmp");
            OutputStream stream = Files.newOutputStream(temporary);
            try {
                stream.write(bytes);
            } finally {
                stream.close();
            }
            try {
                Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING);
            }
            temporary = null;
        } catch (IOException e) {
            throw new JobFailure("io_error", "cannot write " + target + ": " + e, null);
        } finally {
            if (temporary != null) {
                try {
                    Files.deleteIfExists(temporary);
                } catch (IOException e) {
                    // Left behind under a dot name, never under the name of a PNG.
                }
            }
        }
    }
}
