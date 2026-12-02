package io.github.kyoonit.mas.bridge;

/**
 * Where the scene lands on the canvas. Linear model, the same in every family (RENDERING_GUIDE,
 * section 9): canvas position, as a fraction of the side measured from the centre (x to the right,
 * y downwards) = offset + unit × model position.
 */
public final class Placement {
    /** Inventory icons: the 16 × 16 slot fills the canvas, as in the game. */
    public static final Placement SLOT = new Placement(1.0F, 0.0F, 0.0F);

    /**
     * Size of one block ({@code blockstate}, {@code entity}) or of the inventory slot
     * ({@code inventory}) as a fraction of the canvas side; greater than 0.
     */
    public final float unit;
    /** Position of the scene origin from the canvas centre, as a fraction of the side. */
    public final float offsetX;
    public final float offsetY;

    public Placement(float unit, float offsetX, float offsetY) {
        if (!(unit > 0.0F) || Float.isInfinite(unit) || Float.isNaN(offsetX) || Float.isNaN(offsetY)
                || Float.isInfinite(offsetX) || Float.isInfinite(offsetY)) {
            throw new IllegalArgumentException("invalid placement " + unit + ", " + offsetX + ", " + offsetY);
        }
        this.unit = unit;
        this.offsetX = offsetX;
        this.offsetY = offsetY;
    }

    @Override
    public String toString() {
        return "Placement(unit " + unit + ", offset " + offsetX + ", " + offsetY + ")";
    }
}
