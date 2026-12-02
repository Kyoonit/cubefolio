package io.github.kyoonit.mas.session;

/** A job that ends with {@code failed}: one of the codes of {@code Protocol.RENDER_FAILURE_CODES}. */
final class JobFailure extends Exception {
    private static final long serialVersionUID = 1L;

    final String code;
    /** Stack trace or measure behind the failure, or null. */
    final String detail;

    JobFailure(String code, String message, String detail) {
        super(message);
        this.code = code;
        this.detail = detail;
    }
}
