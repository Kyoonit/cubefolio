package io.github.kyoonit.mas.adapter.fabric1212.render;

import io.github.kyoonit.mas.adapter.fabric1212.mixin.ItemLayerAccessor;
import io.github.kyoonit.mas.adapter.fabric1212.mixin.ItemStackRenderStateAccessor;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.renderer.item.BlockModelWrapper;
import net.minecraft.client.renderer.item.BundleSelectedItemSpecialRenderer;
import net.minecraft.client.renderer.item.CompositeModel;
import net.minecraft.client.renderer.item.ConditionalItemModel;
import net.minecraft.client.renderer.item.EmptyModel;
import net.minecraft.client.renderer.item.ItemModel;
import net.minecraft.client.renderer.item.ItemStackRenderState;
import net.minecraft.client.renderer.item.MissingItemModel;
import net.minecraft.client.renderer.item.RangeSelectItemModel;
import net.minecraft.client.renderer.item.SelectItemModel;
import net.minecraft.client.renderer.item.SpecialModelWrapper;
import net.minecraft.client.renderer.special.BannerSpecialRenderer;
import net.minecraft.client.renderer.special.BedSpecialRenderer;
import net.minecraft.client.renderer.special.ChestSpecialRenderer;
import net.minecraft.client.renderer.special.ConduitSpecialRenderer;
import net.minecraft.client.renderer.special.DecoratedPotSpecialRenderer;
import net.minecraft.client.renderer.special.HangingSignSpecialRenderer;
import net.minecraft.client.renderer.special.ShieldSpecialRenderer;
import net.minecraft.client.renderer.special.ShulkerBoxSpecialRenderer;
import net.minecraft.client.renderer.special.SkullSpecialRenderer;
import net.minecraft.client.renderer.special.SpecialModelRenderer;
import net.minecraft.client.renderer.special.StandingSignSpecialRenderer;
import net.minecraft.client.renderer.special.TridentSpecialRenderer;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.core.Direction;
import net.minecraft.core.component.DataComponents;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.util.RandomSource;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.item.ItemStack;

/**
 * What the game of 1.21.4 (source variant {@code mc1214}) says about the look of an inventory icon,
 * for the render hints of the enumeration: the stack resolved by the item model resolver in the GUI
 * context, as {@link ItemScene} draws it, and the item model its {@code item_model} component names.
 * Same hints as the 1.21.11 agent, read from 1.21.4's classes:
 *
 * <ul>
 * <li>{@code model}: the {@code item_model} identifier; {@code modelKind}: the kind of that item
 * model ({@code BlockModelWrapper} → {@code block}, {@code RangeSelectItemModel} →
 * {@code range_select}…);</li>
 * <li>{@code special}: the first special renderer of the resolved layers ({@code ChestSpecialRenderer}
 * → {@code chest}); {@code tinted}: a layer has tint sources; {@code glint}: a layer has a glint;</li>
 * <li>{@code animated}: a quad of a layer's model uses a sprite with several frames (1.21.4's render
 * state does not tell it, 1.21.5's does; the studio draws the first frame).</li>
 * </ul>
 *
 * 1.21.4 has no {@code oversized_in_gui} item property yet: no {@code oversized} hint.
 */
final class ItemFacts {
    /**
     * The Mojang names of the item models and special renderers of 1.21.4 (every one of
     * net.minecraft.client.renderer.item and .special). These versions run with intermediary names,
     * so {@link Class#getSimpleName()} gives nothing readable: the class literals below are remapped
     * with the jar, the strings are not.
     */
    private static final Map<Class<?>, String> NAMES = names();

    private ItemFacts() {
    }

    private static Map<Class<?>, String> names() {
        Map<Class<?>, String> names = new HashMap<>();
        names.put(BlockModelWrapper.class, "BlockModelWrapper");
        names.put(BundleSelectedItemSpecialRenderer.class, "BundleSelectedItemSpecialRenderer");
        names.put(CompositeModel.class, "CompositeModel");
        names.put(ConditionalItemModel.class, "ConditionalItemModel");
        names.put(EmptyModel.class, "EmptyModel");
        names.put(MissingItemModel.class, "MissingItemModel");
        names.put(RangeSelectItemModel.class, "RangeSelectItemModel");
        names.put(SelectItemModel.class, "SelectItemModel");
        names.put(SpecialModelWrapper.class, "SpecialModelWrapper");
        names.put(BannerSpecialRenderer.class, "BannerSpecialRenderer");
        names.put(BedSpecialRenderer.class, "BedSpecialRenderer");
        names.put(ChestSpecialRenderer.class, "ChestSpecialRenderer");
        names.put(ConduitSpecialRenderer.class, "ConduitSpecialRenderer");
        names.put(DecoratedPotSpecialRenderer.class, "DecoratedPotSpecialRenderer");
        names.put(HangingSignSpecialRenderer.class, "HangingSignSpecialRenderer");
        names.put(ShieldSpecialRenderer.class, "ShieldSpecialRenderer");
        names.put(ShulkerBoxSpecialRenderer.class, "ShulkerBoxSpecialRenderer");
        names.put(SkullSpecialRenderer.class, "SkullSpecialRenderer");
        names.put(StandingSignSpecialRenderer.class, "StandingSignSpecialRenderer");
        names.put(TridentSpecialRenderer.class, "TridentSpecialRenderer");
        return names;
    }

    /** The render hints of one stack, and whether code (not only its model files) decides its look. */
    record Looks(Map<String, Object> hints, boolean codeDriven) {
    }

    static Looks looks(Minecraft mc, ClientLevel level, ItemStack stack) {
        // A fresh state for each stack: a reused one keeps the tint arrays of the stack before.
        ItemStackRenderState state = new ItemStackRenderState();
        mc.getItemModelResolver().updateForTopItem(state, stack, ItemDisplayContext.GUI, false, level, mc.player, 0);
        ItemStackRenderStateAccessor access = (ItemStackRenderStateAccessor) state;
        ItemStackRenderState.LayerRenderState[] layers = access.mas$layers();
        String special = null;
        boolean tinted = false;
        boolean foil = false;
        boolean animated = false;
        RandomSource random = RandomSource.create();
        for (int i = 0; i < access.mas$activeLayerCount(); i++) {
            ItemLayerAccessor layer = (ItemLayerAccessor) layers[i];
            SpecialModelRenderer<Object> renderer = layer.mas$specialRenderer();
            if (renderer != null && special == null) {
                special = GameFacts.snakeName(GameFacts.mojangSimpleName(NAMES, renderer.getClass()),
                        "SpecialRenderer", "Renderer");
            }
            int[] tints = layer.mas$tintLayers();
            tinted |= tints != null && tints.length > 0;
            foil |= layer.mas$foilType() != ItemStackRenderState.FoilType.NONE;
            animated |= layer.mas$model() != null && animated(layer.mas$model(), random);
        }
        ResourceLocation modelId = stack.get(DataComponents.ITEM_MODEL);
        ItemModel model = modelId == null ? null : mc.getModelManager().getItemModel(modelId);
        boolean staticModel = model == null || model instanceof BlockModelWrapper || model instanceof EmptyModel
                || model instanceof MissingItemModel;

        Map<String, Object> hints = new LinkedHashMap<>();
        hints.put("model", modelId == null ? null : modelId.toString());
        hints.put("modelKind", model == null ? null
                : GameFacts.snakeName(GameFacts.mojangSimpleName(NAMES, model.getClass()), "ItemModelWrapper",
                        "ModelWrapper", "ItemModel", "Model"));
        hints.put("special", special);
        hints.put("tinted", tinted);
        hints.put("animated", animated);
        hints.put("glint", foil);
        return new Looks(hints, special != null || tinted || animated || !staticModel);
    }

    /** Turns the enchantment glint off on every layer ({@code glint: off}). */
    static void removeGlint(ItemStackRenderState state) {
        ItemStackRenderStateAccessor access = (ItemStackRenderStateAccessor) state;
        ItemStackRenderState.LayerRenderState[] layers = access.mas$layers();
        for (int i = 0; i < access.mas$activeLayerCount(); i++) {
            layers[i].setFoilType(ItemStackRenderState.FoilType.NONE);
        }
    }

    /** Whether a sprite of {@code model} has several frames (the studio draws its first one). */
    private static boolean animated(BakedModel model, RandomSource random) {
        List<BakedQuad> quads = new ArrayList<>();
        for (Direction direction : Direction.values()) {
            random.setSeed(42L);
            quads.addAll(model.getQuads(null, direction, random));
        }
        random.setSeed(42L);
        quads.addAll(model.getQuads(null, null, random));
        for (BakedQuad quad : quads) {
            if (quad.getSprite().contents().getUniqueFrames().limit(2).count() > 1) {
                return true;
            }
        }
        return false;
    }
}
