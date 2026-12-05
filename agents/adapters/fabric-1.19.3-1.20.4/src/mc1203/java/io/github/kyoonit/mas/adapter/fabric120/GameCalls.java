package io.github.kyoonit.mas.adapter.fabric120;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexSorting;
import io.github.kyoonit.mas.adapter.fabric120.mixin.DisplayAccessor;
import io.github.kyoonit.mas.bridge.RenderFailure;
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
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.locale.Language;
import net.minecraft.world.entity.Display;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.CreativeModeTabs;
import net.minecraft.world.item.ItemDisplayContext;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.PitcherCropBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.DoubleBlockHalf;
import net.minecraft.world.level.levelgen.WorldDimensions;
import net.minecraft.world.level.levelgen.WorldOptions;
import org.joml.Matrix4f;

/**
 * The game calls that differ inside the family, for Minecraft 1.20.3 and 1.20.4 (source variant
 * {@code mc1203}, D-57): one class per variant, the same methods in each, the rest of the adapter
 * being shared ({@code src/main}). Against {@code mc1200}, only the world opening differs: 1.20.3
 * replaced {@code loadLevel(Screen, String)} by {@code checkForBackupAndLoad(String, Runnable)}, and
 * {@code createFreshLevel} takes the screen to go back to when the creation fails.
 */
public final class GameCalls {
    private GameCalls() {
    }

    // ---- studio world ---------------------------------------------------------------------------

    /**
     * Opens the existing world {@code world}; an unreadable world leaves an error screen, and a load
     * the game cancels (a backup it would ask for) goes back to the title screen.
     */
    public static void loadWorld(Minecraft mc, String world) {
        mc.createWorldOpenFlows().checkForBackupAndLoad(world, () -> mc.setScreen(new TitleScreen()));
    }

    /**
     * Creates the world {@code world} (blocking: its data is built here) and starts its server; a
     * failed creation goes back to the title screen.
     */
    public static void createWorld(Minecraft mc, String world, LevelSettings settings, WorldOptions options,
            Function<RegistryAccess, WorldDimensions> dimensions) {
        mc.createWorldOpenFlows().createFreshLevel(world, settings, options, dimensions, new TitleScreen());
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

    /** The tab's name in the game's tab registry. */
    public static String tabId(CreativeModeTab tab) {
        return BuiltInRegistries.CREATIVE_MODE_TAB.getKey(tab).toString();
    }

    // ---- drawing --------------------------------------------------------------------------------

    /** The projection of the game's GUI, with its sorting of translucent quads by depth. */
    public static void setGuiProjection(Matrix4f projection) {
        RenderSystem.setProjectionMatrix(projection, VertexSorting.ORTHOGRAPHIC_Z);
    }

    /** One item model drawn in the GUI display context. */
    public static void renderGuiItem(ItemRenderer renderer, ItemStack stack, PoseStack pose, MultiBufferSource buffers,
            int light, int overlay, BakedModel model) {
        renderer.render(stack, ItemDisplayContext.GUI, false, pose, buffers, light, overlay, model);
    }

    // ---- blocks ---------------------------------------------------------------------------------

    /** The pitcher crop, a tall crop that is not a tall plant (absent before 1.20). */
    public static boolean isPitcherCrop(Block block) {
        return block instanceof PitcherCropBlock;
    }

    /** The upper block the game grows over a pitcher crop from stage 3, or null. */
    public static BlockState pitcherCropTop(BlockState crop) {
        if (!(crop.getBlock() instanceof PitcherCropBlock) || crop.getValue(PitcherCropBlock.AGE) < 3) {
            return null;
        }
        return crop.setValue(PitcherCropBlock.HALF, DoubleBlockHalf.UPPER);
    }

    /** A block model as the game's single-block path draws it (model, out-of-world tint, render type). */
    public static void renderBlockModel(Minecraft mc, BlockState state, PoseStack pose, MultiBufferSource buffers,
            int light, int overlay) {
        mc.getBlockRenderer().renderSingleBlock(state, pose, buffers, light, overlay);
    }

    // ---- entities -------------------------------------------------------------------------------

    /**
     * Builds the render state a display entity (block, item, text) is drawn from, as its first client
     * tick does: from 1.20 {@code DisplayRenderer} draws nothing without it. The game builds it in
     * {@code Display.tick} once the entity's data has arrived ({@code updateRenderState}, set by
     * {@code onSyncedDataUpdated}); a portrait entity gets no data from a server, so the flag is set
     * as that arrival sets it, then the game's own tick runs once and makes the state from the
     * entity's data ({@code createFreshRenderState}, {@code updateRenderSubState}). Nothing else in
     * that tick applies to it: no vehicle, no interpolation start or duration to read, no teleport
     * target (1.20.2 and later); its age stays 0. If the tick still leaves no state, the portrait is
     * refused ({@code unsupported}), never drawn empty.
     */
    public static void buildRenderState(Entity entity, String typeId) throws RenderFailure {
        if (entity instanceof Display display) {
            ((DisplayAccessor) display).mas$setUpdateRenderState(true);
            display.tick();
            if (display.renderState() == null) {
                throw new RenderFailure("unsupported", typeId + ": the game's client tick did not build the display "
                        + "entity's render state");
            }
        }
    }
}
