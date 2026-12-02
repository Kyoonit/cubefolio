package io.github.kyoonit.mas.bridge;

/** Outcome of {@link GameBridge#enterStudio}: exactly one of the two methods is called, once. */
public interface StudioListener {
    void ready(StudioReport report);

    /**
     * @param code snake_case error code, for example {@code studio_failed}
     * @param message what went wrong, for the user
     */
    void failed(String code, String message);
}
