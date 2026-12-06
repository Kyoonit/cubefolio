package io.github.kyoonit.mas.adapter.legacy16;

import io.github.kyoonit.mas.adapter.legacy16.mixin.WitherEntityAccessor;
import java.util.List;
import net.minecraft.block.Block;
import net.minecraft.block.spawner.MobSpawner;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.BlockRenderer;
import net.minecraft.client.render.texture.Sprite;
import net.minecraft.client.render.texture.TextureAtlas;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.entity.Entity;
import net.minecraft.entity.living.LivingEntity;
import net.minecraft.entity.living.mob.MobCategory;
import net.minecraft.entity.living.mob.MobEntity;
import net.minecraft.entity.living.mob.monster.boss.WitherEntity;
import net.minecraft.entity.vehicle.SpawnerMinecartEntity;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NbtList;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.WorldSettings__GameMode;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * What Minecraft 1.6 does its own way, kept apart from the code it shares with the 1.3 to 1.5 agent
 * (the same shape: numeric ids, no framebuffer): resource-pack atlases addressed by identifier,
 * whose still sprites lose their pixels once stitched (as in 1.7), custom names on mobs, the spawner
 * minecart, commands that return their result, the game rule {@code doDaylightCycle} (1.6.1).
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
     * studio session shows (animations are frozen). Its icon then fills the slot opaque, blending being
     * off in the slots ({@link LegacyRenderBackend#drawnOpaqueInSlot}): lava, the signs' planks. 1.6
     * frees a still sprite's pixels once stitched: the atlas the game uploaded is read back
     * ({@link OpaqueSprites}).
     */
    static boolean opaqueIcon(ItemStack stack) {
        return OpaqueSprites.opaque(stack.getSprite(), stack.getAtlasType());
    }

    /** Binds the block atlas, as the GUI item renderer does before a block. */
    static void bindBlockAtlas(Minecraft mc) {
        mc.getTextureManager().bind(TextureAtlas.BLOCKS_LOCATION);
    }

    private static String spriteName(Sprite sprite) {
        return sprite == null ? null : sprite.getName();
    }

    // ---- items ---------------------------------------------------------------------------------

    /** The enchanted book (1.4.6), whose stacks the search tab lists one per enchantment and level. */
    static boolean isEnchantedBook(Item item) {
        return item == Item.ENCHANTED_BOOK;
    }

    /** The books {@code CreativeInventoryScreen.search} adds after the items of the tabs. */
    static void addEnchantedBooks(List<ItemStack> list) {
        for (Enchantment enchantment : Enchantment.BY_ID) {
            if (enchantment != null && enchantment.category != null) {
                Item.ENCHANTED_BOOK.addToCreativeMenu(enchantment, list);
            }
        }
    }

    static NbtList storedEnchantments(ItemStack stack) {
        return Item.ENCHANTED_BOOK.getStoredEnchantments(stack);
    }

    /** Whether the block is the command block (1.4.2), the one block only operators use. */
    static boolean operatorBlock(Block block) {
        return block == Block.COMMAND_BLOCK;
    }

    // ---- entities ------------------------------------------------------------------------------

    /** The portrait shows no name: only mobs carry a custom name in 1.6. */
    static void clearCustomName(Entity entity) {
        if (entity instanceof MobEntity) {
            ((MobEntity) entity).setCustomName("");
            ((MobEntity) entity).setCustomNameVisibility(false);
        }
    }

    /**
     * The poses only some versions need: the wither's side heads (they look at their targets) along
     * the body; the caged mob of a spawner minecart, made by the spawner when first drawn, made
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
                if (shown instanceof LivingEntity) {
                    LivingEntity mob = (LivingEntity) shown;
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

    /**
     * Settles the world, on the server thread: peaceful, no spawning, the studio's time held by the
     * game rule doDaylightCycle (1.6.1), clear sky. doWeatherCycle does not exist before 1.11: weather
     * clear with a very long duration instead. Returns "" on success, else what failed.
     */
    static String applyRules(IntegratedServer server, long time) {
        server.setDifficulty(0); // peaceful: 1.6 numbers its difficulties
        String[] commands = {"gamerule doDaylightCycle false", "gamerule doMobSpawning false", "time set " + time,
                "weather clear 1000000"};
        for (String command : commands) {
            int result = server.getCommandHandler().run(server, command);
            if (result < 1) {
                return "the command '" + command + "' did not succeed (result " + result + ")";
            }
        }
        return "";
    }
}
