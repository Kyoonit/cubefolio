package io.github.kyoonit.mas.adapter.fabric120;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import java.util.Collection;
import java.util.List;
import java.util.function.Function;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.entity.ItemRenderer;
import net.minecraft.client.resources.language.ClientLanguage;
import net.minecraft.client.resources.model.BakedModel;
import net.minecraft.core.RegistryAccess;
import net.minecraft.locale.Language;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.CreativeModeTabs;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.WorldDimensions;
import net.minecraft.world.level.levelgen.WorldOptions;
import org.joml.Matrix4f;

/**
 * The game calls that differ inside the family, for Minecraft 1.19.4 (source variant {@code mc1194},
 * D-57): one class per variant, the same methods in each, the rest of the adapter being shared
 * ({@code src/main}). Against {@code mc1200}: the creative tabs are not registered yet (their names
 * come from {@link TabIds}), the projection has no {@code VertexSorting} (the buffers of translucent
 * quads are sorted as the game's GUI of this version sorts them) and there is no pitcher crop.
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
        return mc.getLanguageManager().getSelected();
    }

    public static Collection<String> languageCodes(Minecraft mc) {
        return mc.getLanguageManager().getLanguages().keySet();
    }

    public static void selectLanguage(Minecraft mc, String code) {
        mc.getLanguageManager().setSelected(code);
    }

    /** The translations of {@code code} alone, read from the game's resources. */
    public static Language loadLanguage(Minecraft mc, String code) {
        return ClientLanguage.loadFrom(mc.getResourceManager(), List.of(code), false);
    }

    // ---- creative tabs --------------------------------------------------------------------------

    /** Builds the tabs as for a player with operator rights, with the studio world's features. */
    public static void rebuildCreativeTabs(ClientLevel level) {
        CreativeModeTabs.tryRebuildTabContents(level.enabledFeatures(), true, level.registryAccess());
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
        renderer.render(stack, ItemDisplayContext.GUI, false, pose, buffers, light, overlay, model);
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

    /** A block model as the game's single-block path draws it (model, out-of-world tint, render type). */
    public static void renderBlockModel(Minecraft mc, BlockState state, PoseStack pose, MultiBufferSource buffers,
            int light, int overlay) {
        mc.getBlockRenderer().renderSingleBlock(state, pose, buffers, light, overlay);
    }

    // ---- entities -------------------------------------------------------------------------------

    /**
     * Nothing to build: the display entities of 1.19.4 are drawn from their data itself
     * ({@code DisplayRenderer} reads the entity), as every other entity of this version.
     */
    public static void buildRenderState(Entity entity, String typeId) {
    }
}
