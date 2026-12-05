package io.github.kyoonit.mas.adapter.fabric120;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.function.Function;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.ItemBlockRenderTypes;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.block.BlockRenderDispatcher;
import net.minecraft.client.renderer.block.model.ItemTransforms;
import net.minecraft.client.renderer.entity.ItemRenderer;
import net.minecraft.client.resources.language.ClientLanguage;
import net.minecraft.client.resources.language.LanguageInfo;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.core.RegistryAccess;
import net.minecraft.locale.Language;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.CreativeModeTabs;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.GrassColor;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.WorldDimensions;
import net.minecraft.world.level.levelgen.WorldOptions;
import org.joml.Matrix4f;

/**
 * The game calls that differ inside the family, for Minecraft 1.19.3 (source variant {@code mc1193},
 * D-57): one class per variant, the same methods in each, the rest of the adapter being shared
 * ({@code src/main}). Against {@code mc1194}: languages are {@code LanguageInfo} objects and not
 * codes, the creative tabs are built without the registries (no painting variants in the tabs yet),
 * and an item's display context is {@code ItemTransforms.TransformType}.
 */
public final class GameCalls {
    private GameCalls() {
    }

    // ---- studio world ---------------------------------------------------------------------------

    /** Opens the existing world {@code world}; an unreadable world leaves an error screen. */
    public static void loadWorld(Minecraft mc, String world) {
        mc.createWorldOpenFlows().loadLevel(new TitleScreen(), world);
    }

    /** Creates the world {@code world} (blocking: its data is built here) and starts its server. */
    public static void createWorld(Minecraft mc, String world, LevelSettings settings, WorldOptions options,
            Function<RegistryAccess, WorldDimensions> dimensions) {
        mc.createWorldOpenFlows().createFreshLevel(world, settings, options, dimensions);
    }

    // ---- languages ------------------------------------------------------------------------------

    public static String selectedLanguage(Minecraft mc) {
        LanguageInfo selected = mc.getLanguageManager().getSelected();
        return selected == null ? null : selected.getCode();
    }

    /** The codes of the game's languages, in its order (sorted by code). */
    public static Collection<String> languageCodes(Minecraft mc) {
        List<String> codes = new ArrayList<>();
        for (LanguageInfo language : mc.getLanguageManager().getLanguages()) {
            codes.add(language.getCode());
        }
        return codes;
    }

    public static void selectLanguage(Minecraft mc, String code) {
        mc.getLanguageManager().setSelected(language(mc, code));
    }

    /** The translations of {@code code} alone, read from the game's resources. */
    public static Language loadLanguage(Minecraft mc, String code) {
        return ClientLanguage.loadFrom(mc.getResourceManager(), List.of(language(mc, code)));
    }

    private static LanguageInfo language(Minecraft mc, String code) {
        LanguageInfo language = mc.getLanguageManager().getLanguage(code);
        if (language == null) {
            throw new IllegalStateException("the game has no language " + code);
        }
        return language;
    }

    // ---- creative tabs --------------------------------------------------------------------------

    /** Builds the tabs as for a player with operator rights, with the studio world's features. */
    public static void rebuildCreativeTabs(ClientLevel level) {
        CreativeModeTabs.tryRebuildTabContents(level.enabledFeatures(), true);
    }

    /** The name the tab has in the tab registry from 1.20 on. */
    public static String tabId(CreativeModeTab tab) {
        return TabIds.byTitle(tab);
    }

    // ---- drawing --------------------------------------------------------------------------------

    /** The projection of the game's GUI (this version gives no sorting with it). */
    public static void setGuiProjection(Matrix4f projection) {
        RenderSystem.setProjectionMatrix(projection);
    }

    /** One item model drawn in the GUI display context. */
    public static void renderGuiItem(ItemRenderer renderer, ItemStack stack, PoseStack pose, MultiBufferSource buffers,
            int light, int overlay, BakedModel model) {
        renderer.render(stack, ItemTransforms.TransformType.GUI, false, pose, buffers, light, overlay, model);
    }

    // ---- blocks ---------------------------------------------------------------------------------

    /** No pitcher crop before 1.20. */
    public static boolean isPitcherCrop(Block block) {
        return false;
    }

    /** No pitcher crop before 1.20. */
    public static BlockState pitcherCropTop(BlockState crop) {
        return null;
    }

    /**
     * A block model as the game's single-block path draws it. Out of a world, 1.19.3 colours tall
     * grass and large fern -1 (white: their colour function reads the biome only); from 1.19.4 the
     * same function gives {@code GrassColor.getDefaultColor()}, that is {@code GrassColor.get(0.5, 1.0)}.
     * Those two take that colour here, from this version's own {@code GrassColor}, as every agent
     * tints a block that only a world colours (RENDERING_GUIDE.md: sugar cane in 1.8); the model,
     * render type and light are the single-block path's. Every other block goes through
     * {@code renderSingleBlock} unchanged.
     */
    public static void renderBlockModel(Minecraft mc, BlockState state, PoseStack pose, MultiBufferSource buffers,
            int light, int overlay) {
        BlockRenderDispatcher blocks = mc.getBlockRenderer();
        if (!(state.is(Blocks.TALL_GRASS) || state.is(Blocks.LARGE_FERN))
                || mc.getBlockColors().getColor(state, null, null, 0) != -1) {
            blocks.renderSingleBlock(state, pose, buffers, light, overlay);
            return;
        }
        int tint = GrassColor.get(0.5D, 1.0D);
        blocks.getModelRenderer().renderModel(pose.last(),
                buffers.getBuffer(ItemBlockRenderTypes.getRenderType(state, false)), state, blocks.getBlockModel(state),
                (tint >> 16 & 0xFF) / 255.0F, (tint >> 8 & 0xFF) / 255.0F, (tint & 0xFF) / 255.0F, light, overlay);
    }

    // ---- entities -------------------------------------------------------------------------------

    /** Nothing to build: 1.19.3 has no display entity, and its renderers read the entity itself. */
    public static void buildRenderState(Entity entity, String typeId) {
    }
}
