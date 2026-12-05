package io.github.kyoonit.mas.adapter.legacy15;

import io.github.kyoonit.mas.adapter.legacy15.mixin.WitherEntityAccessor;
import net.minecraft.block.Block;
import net.minecraft.block.SkullBlock;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.entity.SkullBlockEntity;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.block.BlockRenderer;
import net.minecraft.entity.Entity;
import net.minecraft.entity.decoration.DecorationEntity;
import net.minecraft.entity.mob.MobCategory;
import net.minecraft.entity.mob.monster.boss.WitherEntity;
import net.minecraft.item.ArmorItem;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.item.SkullItem;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.server.world.ServerWorld;
import net.minecraft.world.WorldData;
import net.minecraft.world.WorldSettings;
import net.minecraft.world.WorldSettings__GameMode;
import net.minecraft.world.gen.WorldGeneratorType;

/**
 * What differs inside the family for Minecraft 1.4.2 to 1.4.7 (shared folder {@code src/era14}, used
 * by the variants {@code src/mc146}, {@code src/mc144} and {@code src/mc142}, D-57): the fixed atlases
 * with their dynamic textures ({@link Atlases}, {@code src/dyn14}), no custom names and no spawner
 * minecart (1.5), commands that return nothing; the wither, the bat, the command block, game rules,
 * the weather command and superflat presets exist (1.4.2). The enchanted book is in {@link Books}.
 * Every era has a class of the same name and methods (src/mc150, src/era14, src/mc130).
 */
final class Era {
    /** The time the weather command gives clear weather, in ticks ("weather clear 1000000"). */
    private static final int CLEAR_TICKS = 1000000 * 20;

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

    /** No custom names before 1.5: nothing to clear. */
    static void clearCustomName(Entity entity) {
    }

    /** The wither's side heads (they look at their targets) along the body. */
    static void poseExtra(Entity entity, float yaw, int sceneId) {
        if (entity instanceof WitherEntity) {
            float[] heads = ((WitherEntityAccessor) entity).mas$sideHeadYaws();
            for (int i = 0; i < heads.length; i++) {
                heads[i] = yaw;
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
     * FlatWorldGeneratorSettings (version 2, numeric block ids, 1.4.2): one bedrock layer (id 7),
     * plains biome (1).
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
     * Settles the world, on the server thread, with the commands of the 1.5 agent: peaceful, no
     * spawning, the studio's time, clear sky for a very long time. A 1.4 command returns nothing (its
     * failure is only a chat message): its effect is read back from the world instead.
     */
    static String applyRules(IntegratedServer server, long time) {
        server.setDifficulty(0); // peaceful: 1.4 numbers its difficulties
        String[] commands = {"gamerule doMobSpawning false", "time set " + time, "weather clear 1000000"};
        for (String command : commands) {
            server.getCommandHandler().run(server, command);
        }
        ServerWorld world = server.worlds[0];
        WorldData data = world.getData();
        if (world.getGameRules().getBoolean("doMobSpawning")) {
            return "the command 'gamerule doMobSpawning false' did not succeed";
        }
        for (ServerWorld each : server.worlds) {
            if (each != null && each.getTimeOfDay() != time) {
                return "the command 'time set " + time + "' did not succeed (time " + each.getTimeOfDay() + ")";
            }
        }
        if (data.isRaining() || data.isThundering() || data.getRainTime() != CLEAR_TICKS) {
            return "the command 'weather clear 1000000' did not succeed";
        }
        return "";
    }
}
