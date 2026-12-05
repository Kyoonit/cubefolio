package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.catalog.DiscoveredValue;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Predicate;
import net.minecraft.block.Block;
import net.minecraft.block.Blocks;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.shape.VoxelShape;
import net.minecraft.block.state.BlockState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.world.ClientWorld;
import net.minecraft.entity.Entity;
import net.minecraft.entity.EntityType;
import net.minecraft.entity.living.mob.MobCategory;
import net.minecraft.entity.living.player.PlayerEntity;
import net.minecraft.fluid.state.FluidState;
import net.minecraft.server.MinecraftServer;
import net.minecraft.util.math.BlockPos;
import net.minecraft.util.math.Box;
import net.minecraft.util.math.Direction;
import net.minecraft.world.Difficulty;
import net.minecraft.world.LightType;
import net.minecraft.world.WorldView;
import net.minecraft.world.biome.Biome;
import net.minecraft.world.biome.Biomes;
import net.minecraft.world.border.WorldBorder;
import net.minecraft.world.chunk.HeightMap;
import net.minecraft.world.dimension.Dimension;

/**
 * The game calls whose form changed between 1.13 and 1.14, for Minecraft 1.13 to 1.13.2
 * (src/common113, shared by the source variants mc1130 and mc1131, D-57).
 */
final class GameCalls {
    private GameCalls() {
    }

    /** Runs {@code task} on the client's game thread (1.13: {@code Minecraft.executeTask}). */
    static void onGameThread(Runnable task) {
        Minecraft.getInstance().executeTask(task);
    }

    /** Runs {@code task} on the integrated server's thread (1.13: {@code MinecraftServer.executeTask}). */
    static void onServerThread(MinecraftServer server, Runnable task) {
        server.executeTask(task);
    }

    /** Peaceful difficulty (1.13: {@code setDifficulty(Difficulty)}). */
    static void setPeaceful(MinecraftServer server) {
        server.setDifficulty(Difficulty.PEACEFUL);
    }

    /** The entities of the client world, global ones (lightning) included. */
    static List<Entity> worldEntities(ClientWorld world) {
        List<Entity> all = new ArrayList<Entity>(world.entities);
        all.addAll(world.globalEntities);
        return all;
    }

    /**
     * The group the game's spawn categories give a type, or null for a type outside them: 1.13's
     * {@code MobCategory} holds the base class of each category (monster, animal, ambient, water).
     */
    static String gameGroup(EntityType<?> type) {
        Class<?> entityClass = type.getType();
        if (entityClass == null) {
            return null;
        }
        for (MobCategory category : MobCategory.values()) {
            if (category.getType().isAssignableFrom(entityClass)) {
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
        }
        return null;
    }

    /** Plants that 1.14 added outside the shared classes: none in 1.13. */
    static boolean isVariantPlant(Block block) {
        return false;
    }

    /** Crops that 1.14 added outside the shared classes: none in 1.13. */
    static boolean isVariantCrop(Block block) {
        return false;
    }

    /** The variant sources of 1.14 only (fox, panda): none in 1.13, null for every source. */
    static List<DiscoveredValue> variantValues(String source) {
        return null;
    }

    /** No entity of 1.13 needs its server to read its saved data: every one is read on the client. */
    static boolean readsDataOnServer(Entity entity) {
        return false;
    }

    /**
     * The colour the game's block colours give {@code state} in a world of plains where it stands
     * alone at the origin (a block it colours only inside a world, by its biome).
     */
    static int worldColor(BlockState state) {
        return Minecraft.getInstance().getBlockColors().get(state, new SingleStateView(state), BlockPos.ORIGIN, 0);
    }

    /**
     * A world of one block at the origin, to ask the game which colour a world would give a block
     * it colours only inside a world. Air everywhere else, full light, plains.
     */
    private static final class SingleStateView implements WorldView {
        private final BlockState state;

        SingleStateView(BlockState state) {
            this.state = state;
        }

        @Override
        public BlockEntity getBlockEntity(BlockPos pos) {
            return null;
        }

        @Override
        public BlockState getBlockState(BlockPos pos) {
            return BlockPos.ORIGIN.equals(pos) ? state : Blocks.AIR.defaultState();
        }

        @Override
        public FluidState getFluidState(BlockPos pos) {
            return getBlockState(pos).getFluidState();
        }

        @Override
        public boolean isAir(BlockPos pos) {
            return getBlockState(pos).isAir();
        }

        @Override
        public Biome getBiome(BlockPos pos) {
            return Biomes.PLAINS;
        }

        @Override
        public int getLight(LightType type, BlockPos pos) {
            return 15;
        }

        @Override
        public int getLight(BlockPos pos, int ambientDarkness) {
            return 15;
        }

        @Override
        public boolean isChunkLoaded(int chunkX, int chunkZ, boolean allowEmpty) {
            return chunkX == 0 && chunkZ == 0;
        }

        @Override
        public boolean hasSkyAccess(BlockPos pos) {
            return true;
        }

        @Override
        public int getHeight(HeightMap.Type type, int x, int z) {
            return x == 0 && z == 0 && !state.isAir() ? 1 : 0;
        }

        @Override
        public PlayerEntity getNearestPlayer(double x, double y, double z, double range, Predicate<Entity> filter) {
            return null;
        }

        @Override
        public int getAmbientDarkness() {
            return 0;
        }

        @Override
        public WorldBorder getWorldBorder() {
            return new WorldBorder();
        }

        @Override
        public boolean isUnobstructed(Entity entity, VoxelShape shape) {
            return true;
        }

        /**
         * The entities in a box: none. 1.13 asks it of every world view; 1.13.1 moved it out of the
         * interface, where this method overrides nothing (hence no {@code @Override}).
         */
        public List<Entity> getEntities(Entity except, Box box) {
            return Collections.<Entity>emptyList();
        }

        @Override
        public int getDirectSignal(BlockPos pos, Direction direction) {
            return 0;
        }

        @Override
        public boolean isClient() {
            return true;
        }

        @Override
        public int getSeaLevel() {
            return 63;
        }

        @Override
        public Dimension getDimension() {
            return Minecraft.getInstance().world == null ? null : Minecraft.getInstance().world.dimension;
        }
    }
}
