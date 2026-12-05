package io.github.kyoonit.mas.adapter.legacy15;

import net.minecraft.block.Block;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.BlockRenderer;
import net.minecraft.entity.Entity;
import net.minecraft.entity.decoration.PaintingEntity;
import net.minecraft.entity.mob.MobCategory;
import net.minecraft.item.ArmorItem;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.server.world.ServerWorld;
import net.minecraft.world.WorldData;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.WorldSettings__GameMode;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * What differs inside the family for Minecraft 1.3.1 and 1.3.2 (source variant {@code src/mc130}, with
 * {@code src/dyn14} and {@code src/before146}, D-57): the fixed atlases with their dynamic textures
 * ({@link Atlases}) as in 1.4; none of what 1.4.2 added: no wither, bat, head, item frame (the painting
 * is the only hanging entity, its facing saved as {@code Dir}), command block, game rules, weather
 * command, superflat preset, nor a time of day apart from the world's age. Every era has a class of
 * the same name and methods (src/mc150, src/era14, src/mc130).
 */
final class Era {
    /** The time 1.4's weather command gives clear weather, in ticks ("weather clear 1000000"). */
    private static final int CLEAR_TICKS = 1000000 * 20;
    /** The key of a hanging entity's facing in its saved data (1.4.2 named it Direction). */
    static final String FACING_KEY = "Dir";

    private Era() {
    }

    // ---- textures ------------------------------------------------------------------------------

    /** The test of {@code ItemRenderer.renderGuiItem} for a three-dimensional block icon. */
    static boolean block3d(ItemStack stack, Block block) {
        return stack.getItem().id < 256 && block != null && BlockRenderer.isItem3d(block.getRenderType());
    }

    /** The texture of a block icon or view: the cell of its top face. */
    static String blockTexture(Block block, int meta) {
        return Atlases.cell(Atlases.BLOCKS, block.getSprite(1, meta));
    }

    /** The texture of a flat icon: its cell of the atlas the GUI draws it from. */
    static String iconTexture(ItemStack stack) {
        return Atlases.cell(Atlases.iconAtlas(stack), stack.getSprite());
    }

    /** Whether a flat icon fills its slot opaque in the session's frame (lava, water, the signs' planks). */
    static boolean opaqueIcon(ItemStack stack) {
        return Atlases.opaqueCell(Atlases.iconAtlas(stack), stack.getSprite());
    }

    /**
     * Whether an icon shows a cell the game draws by code at every tick (water, lava, their flowing
     * cells, fire, the portal, the compass, the clock: {@link Atlases#dynamicCell}).
     */
    static boolean animatedIcon(ItemStack stack, Block block, boolean block3d) {
        return Atlases.dynamicIcon(stack, block, block3d);
    }

    /** Whether a block view shows a cell the game draws by code at every tick. */
    static boolean animatedBlock(Block block, int meta) {
        return Atlases.dynamicBlock(block, meta);
    }

    /** Binds the block atlas, as the GUI item renderer does before a block. */
    static void bindBlockAtlas(Minecraft mc) {
        mc.textureManager.bind(mc.textureManager.load(Atlases.BLOCKS));
    }

    /** Fixes the dynamic textures on the session's frame (game thread, studio world open). */
    static void fixAnimations(Minecraft mc) {
        Atlases.fix(mc.textureManager);
    }

    // ---- items ---------------------------------------------------------------------------------

    /** The name the game shows for a stack: its item's (1.3 has no custom names, nor getHoverName). */
    static String hoverName(ItemStack stack) {
        return stack.getItem().getName(stack);
    }

    /** The tint of a flat icon's layer (white: none): 1.3 asks by metadata. */
    static int colorTint(ItemStack stack, int layer) {
        return stack.getItem().getColorTint(stack.getMetadata(), layer);
    }

    /** No command block before 1.4.2. */
    static boolean operatorBlock(Block block) {
        return false;
    }

    /** Whether the item is worn on the head or body: armour, the pumpkin (no heads before 1.4.2). */
    static boolean wearable(Item item, Block block) {
        return item instanceof ArmorItem || block == Block.PUMPKIN;
    }

    // ---- entities ------------------------------------------------------------------------------

    /** No custom names before 1.5: nothing to clear. */
    static void clearCustomName(Entity entity) {
    }

    /** No wither nor spawner minecart before 1.4.2: nothing more to pose. */
    static void poseExtra(Entity entity, float yaw, int sceneId) {
    }

    /** The group of a creature type of the spawn lists, or null (no ambient creatures before 1.4.2). */
    static String gameGroup(MobCategory category) {
        switch (category) {
            case MONSTER:
                return "monster";
            case WATER_CREATURE:
                return "aquatic";
            case CREATURE:
                return "animal";
            default:
                return null;
        }
    }

    /** Whether the entity hangs on a wall: the painting, the only one before 1.4.2. */
    static boolean isHanging(Entity entity) {
        return entity instanceof PaintingEntity;
    }

    // ---- blocks --------------------------------------------------------------------------------

    /** No heads before 1.4.2. */
    static boolean isSkull(Block block) {
        return false;
    }

    static BlockEntity skull(Block targetBlock, int targetMeta) {
        throw new IllegalStateException("no heads before 1.4.2");
    }

    // ---- studio world --------------------------------------------------------------------------

    /**
     * A new studio world: creative, no structures, commands allowed, superflat. 1.3's superflat has
     * no preset: bedrock, two dirt layers and grass (FlatChunkGenerator), far below the studio spot.
     */
    static WorldSettings studioWorld() {
        WorldSettings settings = new WorldSettings(0L, WorldSettings__GameMode.CREATIVE, false, false,
                WorldGeneratorType.FLAT);
        settings.enableCommands();
        return settings;
    }

    /** The time of a server world: 1.3 has only the world's age, which the time command sets. */
    static long timeOfDay(ServerWorld world) {
        return world.getTime();
    }

    /** As 1.3's "time set" does ({@code ServerWorld.changeTime}: scheduled ticks move with it). */
    static void setTimeOfDay(ServerWorld world, long time) {
        world.changeTime(time);
    }

    /**
     * Settles the world, on the server thread, as the 1.4 and 1.5 agents' commands do, by the code those
     * commands run, since 1.3 has neither game rules nor a weather command: peaceful, no monster and
     * no animal spawning ({@code setAllowedMobSpawns(false, false)}, what doMobSpawning false gives),
     * the studio's time ({@code changeTime}, the time command's call), clear sky for 1,000,000 seconds
     * (the weather command's writes). Read back afterwards.
     */
    static String applyRules(IntegratedServer server, long time) {
        server.setDifficulty(0); // peaceful: 1.3 numbers its difficulties
        for (ServerWorld world : server.worlds) {
            if (world != null) {
                world.setAllowedMobSpawns(false, false);
                world.changeTime(time);
            }
        }
        WorldData data = server.worlds[0].getData();
        data.setRainTime(CLEAR_TICKS);
        data.setThunderTime(CLEAR_TICKS);
        data.setRaining(false);
        data.setThundering(false);
        for (ServerWorld world : server.worlds) {
            if (world != null && world.getTime() != time) {
                return "the studio time was not set (time " + world.getTime() + ")";
            }
        }
        if (data.isRaining() || data.isThundering() || data.getRainTime() != CLEAR_TICKS) {
            return "the clear weather was not set";
        }
        return "";
    }
}
