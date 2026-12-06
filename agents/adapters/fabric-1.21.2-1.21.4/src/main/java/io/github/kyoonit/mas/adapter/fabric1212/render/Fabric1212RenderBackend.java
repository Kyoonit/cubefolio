package io.github.kyoonit.mas.adapter.fabric1212.render;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import io.github.kyoonit.mas.adapter.fabric1212.AgentHooks;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RawEntry;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderPass;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.catalog.Assembly;
import io.github.kyoonit.mas.catalog.AssemblyCatalog;
import io.github.kyoonit.mas.catalog.EntityCatalog;
import io.github.kyoonit.mas.protocol.EntityVariantOptions;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;
import net.minecraft.client.Minecraft;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.RenderShape;
import net.minecraft.world.level.block.state.BlockState;

/**
 * The render backend of Minecraft 1.21.2 to 1.21.4 (family {@code fabric-1.21.2-1.21.4}, wave U5,
 * ported from the 1.21.11 backend with the OpenGL canvas of the 1.20.1 one): enumeration
 * ({@link Enumerator}), preparation of an inventory icon ({@link ItemScene}, one per source variant),
 * a block view ({@link BlockScene}) or an entity portrait ({@link EntityScene}), and the passes drawn
 * through OpenGL offscreen targets of the game ({@link GlCanvas}). Everything runs on the render
 * thread, called by the job scheduler of agents/common once per frame.
 *
 * <p>No substitute is ever drawn (invariant I-1): what the game cannot draw here is an explicit
 * failure ({@code unsupported} for fluids and for an entity the game cannot create here,
 * {@code unknown_target} for an id or data this version does not know).
 */
public final class Fabric1212RenderBackend implements RenderBackend {
    private final int maxCanvas;
    private final Consumer<String> warn = message -> AgentHooks.log("warn", message);
    private final GlCanvas canvas = new GlCanvas();
    private Assemblies assemblies;
    private static final String ENTITY_CATALOG = "/catalog/entities.json";
    private EntityCatalog entityCatalog;

    public Fabric1212RenderBackend(int maxCanvas) {
        this.maxCanvas = maxCanvas;
    }

    /** Largest side of an RGBA8 offscreen target the OpenGL device accepts (render thread). */
    public static int deviceTextureLimit() {
        return GlCanvas.deviceLimit();
    }

    @Override
    public int maxCanvas() {
        return maxCanvas;
    }

    @Override
    public List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants) throws RenderFailure {
        return enumerate(kinds, includeVariants, EntityVariantOptions.DEFAULTS);
    }

    @Override
    public List<RawEntry> enumerate(Set<String> kinds, boolean includeVariants, EntityVariantOptions entityVariants)
            throws RenderFailure {
        return new Enumerator(assemblies(), warn).enumerate(kinds, includeVariants, entityVariants,
                kinds.contains("entity") ? entityCatalog() : null);
    }

    @Override
    public Prepared prepare(RenderTarget target) throws RenderFailure {
        Minecraft mc = Minecraft.getInstance();
        if (!mc.isSameThread()) {
            throw new RenderFailure("game_error", "prepare called outside the render thread");
        }
        if (mc.level == null) {
            throw new RenderFailure("game_error", "the studio world is not loaded");
        }
        try {
            switch (target.render) {
                case "inventory":
                    return new ItemScene(GameFacts.stack(target.id, string(target.data, "components")), target.glint);
                case "blockstate":
                    return blockScene(target);
                case "entity":
                    return EntityScene.create(target);
                default:
                    throw new RenderFailure("unsupported", "unknown render type \"" + target.render + "\"");
            }
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "cannot prepare " + target.id + ": " + failure, failure);
        }
    }

    @Override
    public RenderPass draw(Prepared target, Placement placement, int size, Background background)
            throws RenderFailure {
        if (size < 1 || size > maxCanvas) {
            throw new RenderFailure("canvas_too_large", "a canvas of " + size + " px exceeds the largest target ("
                    + maxCanvas + " px) of this game");
        }
        if (!(target instanceof GlCanvas.Scene)) {
            throw new RenderFailure("game_error", "the target was not prepared by this backend");
        }
        return canvas.draw((GlCanvas.Scene) target, placement, size, background);
    }

    @Override
    public void release(Prepared target) {
        // An item or block scene only holds game objects the garbage collector frees; offscreen
        // targets belong to the canvas pool. An entity scene drops its entity, never added to the
        // studio world.
        if (target instanceof EntityScene entity) {
            entity.release();
        }
    }

    private EntityCatalog entityCatalog() throws RenderFailure {
        if (entityCatalog == null) {
            try (InputStream in = Fabric1212RenderBackend.class.getResourceAsStream(ENTITY_CATALOG)) {
                if (in == null) {
                    throw new RenderFailure("game_error", "the agent jar lacks " + ENTITY_CATALOG);
                }
                entityCatalog = EntityCatalog.load(in);
            } catch (IOException | IllegalArgumentException failure) {
                throw new RenderFailure("game_error", "invalid " + ENTITY_CATALOG + ": " + failure.getMessage(),
                        failure);
            }
        }
        return entityCatalog;
    }

    // ---- block views ------------------------------------------------------------------------

    private Prepared blockScene(RenderTarget target) throws RenderFailure {
        JsonObject data = target.data;
        String assemblyName = string(data, "assembly");
        if (assemblyName != null) {
            Assemblies catalog = assemblies();
            Assembly assembly = catalog.named(assemblyName);
            Block block = GameFacts.block(target.id);
            String key = data.has("variant") ? string(data, "variant") : target.variant;
            List<BlockScene.Part> parts = catalog.parts(assembly, block, catalog.choice(assembly, block, key));
            return checked(new BlockScene(parts), target.id);
        }
        String state = string(data, "state");
        BlockState blockState = state != null ? GameFacts.parseState(state) : blockOf(target.id).defaultBlockState();
        return checked(new BlockScene(Collections.singletonList(new BlockScene.Part(blockState, 0, 0, 0))), target.id);
    }

    /** The block of {@code id}: the block of that name, or the block an item of that name places. */
    private static Block blockOf(String id) throws RenderFailure {
        ResourceLocation name = ResourceLocation.tryParse(id);
        if (name != null && !BuiltInRegistries.BLOCK.containsKey(name) && BuiltInRegistries.ITEM.containsKey(name)
                && BuiltInRegistries.ITEM.getValue(name) instanceof BlockItem blockItem) {
            return blockItem.getBlock();
        }
        return GameFacts.block(id);
    }

    /**
     * Refuses a view the game cannot draw as a block model: a fluid (water, lava, bubble column) is
     * drawn by the level's liquid renderer, outside any block model.
     */
    private static BlockScene checked(BlockScene scene, String id) throws RenderFailure {
        for (int i = 0; i < scene.parts().size(); i++) {
            BlockState state = scene.parts().get(i).state();
            if (state.getRenderShape() == RenderShape.INVISIBLE && !state.getFluidState().isEmpty()
                    && GameFacts.special(state) == null) {
                throw new RenderFailure("unsupported", id + ": " + GameFacts.serialize(state)
                        + " is a fluid, drawn by the level's liquid renderer and not by a block model");
            }
        }
        return scene;
    }

    private Assemblies assemblies() throws RenderFailure {
        if (assemblies == null) {
            try {
                assemblies = new Assemblies(AssemblyCatalog.load(), warn);
            } catch (IllegalStateException failure) {
                throw new RenderFailure("game_error", failure.getMessage(), failure);
            }
        }
        return assemblies;
    }

    private static String string(JsonObject data, String name) {
        JsonElement value = data.get(name);
        return value == null || value.isJsonNull() ? null : value.getAsString();
    }
}
