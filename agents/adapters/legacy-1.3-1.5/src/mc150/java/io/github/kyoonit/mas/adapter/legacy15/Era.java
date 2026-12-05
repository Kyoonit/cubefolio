package io.github.kyoonit.mas.adapter.legacy15;

import io.github.kyoonit.mas.adapter.legacy15.mixin.TextureAtlasSpriteAccessor;
import io.github.kyoonit.mas.adapter.legacy15.mixin.WitherEntityAccessor;
import java.nio.ByteBuffer;
import java.util.List;
import net.minecraft.block.Block;
import net.minecraft.block.SkullBlock;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.entity.SkullBlockEntity;
import net.minecraft.block.spawner.MobSpawner;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.BlockRenderer;
import net.minecraft.client.render.texture.Sprite;
import net.minecraft.client.render.texture.Texture;
import net.minecraft.client.render.texture.TextureAtlasSprite;
import net.minecraft.entity.Entity;
import net.minecraft.entity.decoration.DecorationEntity;
import net.minecraft.entity.mob.MobCategory;
import net.minecraft.entity.mob.MobEntity;
import net.minecraft.entity.mob.monster.boss.WitherEntity;
import net.minecraft.entity.vehicle.SpawnerMinecartEntity;
import net.minecraft.item.ArmorItem;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.SkullItem;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.server.world.ServerWorld;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.WorldSettings__GameMode;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * What differs inside the family for Minecraft 1.5.1 and 1.5.2 (source variant {@code src/mc150},
 * D-57; the rest of the adapter is shared, {@code src/main}): stitched texture atlases with named
 * sprites, custom names, the spawner minecart, commands that return their result. Every era has a
 * class of the same name and methods (src/mc150, src/era14, src/mc130); the enchanted book is in
 * {@link Books} (src/since146).
 */
final class Era {
    private Era() {
    }

    // ---- textures ------------------------------------------------------------------------------

    /** The test of {@code ItemRenderer.renderGuiItem} for a three-dimensional block icon. */
    static boolean block3d(ItemStack stack, Block block) {
        return stack.getAtlasType() == 0 && block != null && BlockRenderer.isItem3d(block.getRenderType());
    }

    /** The texture of a block icon or view: the sprite of its top face. */
    static String blockTexture(Block block, int meta) {
        return spriteName(block.getSprite(1, meta));
    }

    /** The texture of a flat icon. */
    static String iconTexture(ItemStack stack) {
        return spriteName(stack.getSprite());
    }

    /**
     * Whether every pixel of a flat icon's sprite passes the slots' alpha test in frame 0, the frame a
     * studio session shows (animations are frozen). Its icon then fills the slot opaque, blending
     * being off in the slots ({@link LegacyRenderBackend#drawnOpaqueInSlot}): lava, water, the portal,
     * the planks of the signs' automatic items. Read from the frame the game loaded ({@code Texture}
     * keeps its pixels, alpha in the fourth byte of each pixel in both of its layouts).
     */
    static boolean opaqueIcon(ItemStack stack) {
        Sprite sprite = stack.getSprite();
        if (!(sprite instanceof TextureAtlasSprite)) {
            return false;
        }
        List<?> frames = ((TextureAtlasSpriteAccessor) (Object) sprite).mas$frames();
        if (frames == null || frames.isEmpty() || !(frames.get(0) instanceof Texture)) {
            return false;
        }
        ByteBuffer pixels = ((Texture) frames.get(0)).getPixels();
        if (pixels == null || pixels.limit() < 4) {
            return false;
        }
        for (int i = 3; i < pixels.limit(); i += 4) {
            if (!LegacyRenderBackend.drawnOpaqueInSlot(pixels.get(i) & 0xFF)) {
                return false;
            }
        }
        return true;
    }

    /**
     * Whether an icon shows a texture the game draws by code at every tick: none from 1.5. Water, lava,
     * fire and the portal are animation files (stitched frames, frame 0 in a session, the files the
     * engine's graph names); only the compass and the clock pick their frame by code, which their
     * {@code special} hint already says.
     */
    static boolean animatedIcon(ItemStack stack, Block block, boolean block3d) {
        return false;
    }

    /** Whether a block view shows a texture the game draws by code at every tick: none from 1.5. */
    static boolean animatedBlock(Block block, int meta) {
        return false;
    }

    /** Binds the block atlas, as the GUI item renderer does before a block. */
    static void bindBlockAtlas(Minecraft mc) {
        mc.textureManager.bind("/terrain.png");
    }

    /**
     * Nothing to do when the studio world opens: the atlases are stitched with frame 0 of every
     * animation and never ticked during a session, the compass is put at rest after each stitch
     * ({@code TextureAtlasMixin}, {@code CompassSpriteMixin}).
     */
    static void fixAnimations(Minecraft mc) {
    }

    private static String spriteName(Sprite sprite) {
        return sprite == null ? null : sprite.getName();
    }

    // ---- items ---------------------------------------------------------------------------------

    /** The name the game shows for a stack (its tooltip's first line). */
    static String hoverName(ItemStack stack) {
        return stack.getHoverName();
    }

    /** The tint of a flat icon's layer (white: none). */
    static int colorTint(ItemStack stack, int layer) {
        return stack.getItem().getColorTint(stack, layer);
    }

    /** Whether the block is the command block (1.4.2), the one block only operators use. */
    static boolean operatorBlock(Block block) {
        return block == Block.COMMAND_BLOCK;
    }

    // ---- entities ------------------------------------------------------------------------------

    /** The portrait shows no name: only mobs carry a custom name in 1.5. */
    static void clearCustomName(Entity entity) {
        if (entity instanceof MobEntity) {
            ((MobEntity) entity).setCustomName("");
            ((MobEntity) entity).setCustomNameVisibility(false);
        }
    }

    /**
     * The poses only some versions need: the wither's side heads (they look at their targets) along
     * the body; the caged mob of a spawner minecart (1.5), made by the spawner when first drawn, made
     * here by the same call with the scene's network id, its head along its body (yaw 0), as the 1.8
     * agent does.
     */
    static void poseExtra(Entity entity, float yaw, int sceneId) {
        if (entity instanceof WitherEntity) {
            float[] heads = ((WitherEntityAccessor) entity).mas$sideHeadYaws();
            for (int i = 0; i < heads.length; i++) {
                heads[i] = yaw;
            }
        } else if (entity instanceof SpawnerMinecartEntity) {
            MobSpawner spawner = ((SpawnerMinecartEntity) entity).getSpawner();
            Entity shown = spawner.getDisplayEntity();
            if (shown != null) {
                shown.networkId = sceneId;
                if (shown instanceof MobEntity) {
                    MobEntity mob = (MobEntity) shown;
                    mob.headYaw = 0.0F;
                    mob.lastHeadYaw = 0.0F;
                    mob.bodyYaw = 0.0F;
                    mob.lastBodyYaw = 0.0F;
                }
            }
        }
    }

    /** The group of a creature type of the spawn lists, or null. */
    static String gameGroup(MobCategory category) {
        switch (category) {
            case MONSTER:
                return "monster";
            case WATER_CREATURE:
                return "aquatic";
            case CREATURE:
            case AMBIENT:
                return "animal";
            default:
                return null;
        }
    }

    /** Whether the entity hangs on a wall (painting, item frame): it turns by +yaw before 1.8. */
    static boolean isHanging(Entity entity) {
        return entity instanceof DecorationEntity;
    }

    /** The key of a hanging entity's facing in its saved data (1.4.2). */
    static final String FACING_KEY = "Direction";

    /** Whether the item is worn on the head or body: armour, a head (1.4.2), the pumpkin. */
    static boolean wearable(Item item, Block block) {
        return item instanceof ArmorItem || item instanceof SkullItem || block == Block.PUMPKIN;
    }

    // ---- blocks ----------------------------------------------------------------------------------

    /** Whether the block is a head (1.4.2), drawn by its block entity renderer. */
    static boolean isSkull(Block block) {
        return block instanceof SkullBlock;
    }

    /**
     * A head whose block and metadata are the target's. The captured locals must not be named
     * {@code block}: inside the anonymous subclass that name is the inherited cache field
     * {@code BlockEntity.block}.
     */
    static BlockEntity skull(final Block targetBlock, final int targetMeta) {
        return new SkullBlockEntity() {
            @Override
            public Block getBlock() {
                return targetBlock;
            }

            @Override
            public int getBlockMetadata() {
                return targetMeta;
            }
        };
    }

    // ---- studio world --------------------------------------------------------------------------

    /**
     * A new studio world: creative, no structures, commands allowed, superflat with the preset of
     * FlatWorldGeneratorSettings (version 2, numeric block ids): one bedrock layer (id 7), plains
     * biome (1).
     */
    static WorldSettings studioWorld() {
        WorldSettings settings = new WorldSettings(0L, WorldSettings__GameMode.CREATIVE, false, false,
                WorldGeneratorType.FLAT);
        settings.setGeneratorOptions("2;7;1;");
        settings.enableCommands();
        return settings;
    }

    /** The time of day of a server world (1.4.2: separate from the world's age). */
    static long timeOfDay(ServerWorld world) {
        return world.getTimeOfDay();
    }

    static void setTimeOfDay(ServerWorld world, long time) {
        world.setTimeOfDay(time);
    }

    /**
     * Settles the world, on the server thread: peaceful, no spawning, the studio's time, clear sky.
     * doWeatherCycle does not exist before 1.11: weather clear with a very long duration instead.
     * Returns "" on success, else what failed.
     */
    static String applyRules(IntegratedServer server, long time) {
        server.setDifficulty(0); // peaceful: 1.5 numbers its difficulties
        String[] commands = {"gamerule doMobSpawning false", "time set " + time, "weather clear 1000000"};
        for (String command : commands) {
            int result = server.getCommandHandler().run(server, command);
            if (result < 1) {
                return "the command '" + command + "' did not succeed (result " + result + ")";
            }
        }
        return "";
    }
}
