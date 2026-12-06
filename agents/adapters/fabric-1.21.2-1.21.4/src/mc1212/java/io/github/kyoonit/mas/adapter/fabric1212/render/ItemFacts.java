package io.github.kyoonit.mas.adapter.fabric1212.render;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.block.model.BakedOverrides;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.core.Direction;
import net.minecraft.util.RandomSource;
import net.minecraft.world.item.ItemStack;

/**
 * What the game of 1.21.2 or 1.21.3 (source variant {@code mc1212}) says about the look of an
 * inventory icon, for the render hints of the enumeration: the baked model the item renderer picks
 * for the stack, as {@link ItemScene} draws it. Same hints as the 1.20.1 agent (these versions still
 * resolve items through baked models and their overrides):
 *
 * <ul>
 * <li>{@code special}: {@code builtin} when the model is drawn by the block entity item renderer
 * (chests, beds, banners, shields, heads...);</li>
 * <li>{@code tinted}: a quad of the model is tinted by an item colour; {@code animated}: a quad uses
 * a sprite with several frames (the studio draws the first one);</li>
 * <li>{@code overrides}: the model has overrides (compass, clock, bow, crossbow...); {@code glint}:
 * the stack has the enchantment glint.</li>
 * </ul>
 */
final class ItemFacts {
    private ItemFacts() {
    }

    /** The render hints of one stack, and whether code (not only its model files) decides its look. */
    record Looks(Map<String, Object> hints, boolean codeDriven) {
    }

    static Looks looks(Minecraft mc, ClientLevel level, ItemStack stack) {
        BakedModel model = mc.getItemRenderer().getModel(stack, level, mc.player, 0);
        RandomSource random = RandomSource.create();
        List<BakedQuad> quads = quads(model, random);
        boolean special = model.isCustomRenderer();
        boolean tinted = false;
        boolean animated = false;
        for (BakedQuad quad : quads) {
            tinted |= quad.isTinted();
            animated |= quad.getSprite().contents().getUniqueFrames().limit(2).count() > 1;
        }
        boolean overrides = model.overrides() != BakedOverrides.EMPTY;

        Map<String, Object> hints = new LinkedHashMap<>();
        hints.put("special", special ? "builtin" : null);
        hints.put("tinted", tinted);
        hints.put("animated", animated);
        hints.put("overrides", overrides);
        hints.put("glint", stack.hasFoil());
        return new Looks(hints, special || tinted || animated || overrides);
    }

    private static List<BakedQuad> quads(BakedModel model, RandomSource random) {
        List<BakedQuad> quads = new ArrayList<>();
        for (Direction direction : Direction.values()) {
            random.setSeed(42L);
            quads.addAll(model.getQuads(null, direction, random));
        }
        random.setSeed(42L);
        quads.addAll(model.getQuads(null, null, random));
        return quads;
    }
}
