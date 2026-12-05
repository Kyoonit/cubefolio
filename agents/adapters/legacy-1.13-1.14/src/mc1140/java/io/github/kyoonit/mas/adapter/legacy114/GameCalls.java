package io.github.kyoonit.mas.adapter.legacy114;

import io.github.kyoonit.mas.catalog.DiscoveredValue;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.block.BambooBlock;
import net.minecraft.block.BambooSaplingBlock;
import net.minecraft.block.Block;
import net.minecraft.block.Blocks;
import net.minecraft.block.BerryBushBlock;
import net.minecraft.block.entity.BlockEntity;
import net.minecraft.block.state.BlockState;
import net.minecraft.client.Minecraft;
import net.minecraft.client.world.ClientWorld;
import net.minecraft.entity.Entity;
import net.minecraft.entity.EntityType;
import net.minecraft.entity.living.mob.passive.VillagerEntity;
import net.minecraft.fluid.state.FluidState;
import net.minecraft.server.MinecraftServer;
import net.minecraft.util.math.BlockPos;
import net.minecraft.world.BlockBiomeView;
import net.minecraft.world.Difficulty;
import net.minecraft.world.LightType;
import net.minecraft.world.biome.Biome;
import net.minecraft.world.biome.Biomes;
import net.minecraft.unmapped.C_39394311;
import net.minecraft.unmapped.C_93955679;

/**
 * The game calls whose form changed between 1.13 and 1.14, for Minecraft 1.14 to 1.14.4 (source
 * variant mc1140, D-57).
 */
final class GameCalls {
    private GameCalls() {
    }

    /** Runs {@code task} on the client's game thread (1.14: the client is a {@code BlockableEventLoop}). */
    static void onGameThread(Runnable task) {
        Minecraft.getInstance().execute(task);
    }

    /** Runs {@code task} on the integrated server's thread (1.14: {@code BlockableEventLoop.execute}). */
    static void onServerThread(MinecraftServer server, Runnable task) {
        server.execute(task);
    }

    /** Peaceful difficulty (1.14: {@code setDifficulty(Difficulty, force)}). */
    static void setPeaceful(MinecraftServer server) {
        server.setDifficulty(Difficulty.PEACEFUL, true);
    }

    /** The entities of the client world, global ones (lightning) included. */
    static List<Entity> worldEntities(ClientWorld world) {
        List<Entity> all = new ArrayList<Entity>();
        for (Entity entity : world.m_95018451()) {
            all.add(entity);
        }
        return all;
    }

    /**
     * The group the game's spawn category gives a type ({@code MISC} says nothing: villagers, golems,
     * vehicles and projectiles all share it). The catalog's table wins over it.
     */
    static String gameGroup(EntityType<?> type) {
        switch (type.getType()) {
            case MONSTER:
                return "monster";
            case CREATURE:
            case AMBIENT:
                return "animal";
            case WATER_CREATURE:
                return "aquatic";
            default:
                return null;
        }
    }

    /** Plants that are not of a shared class: bamboo and its shoot (1.14). */
    static boolean isVariantPlant(Block block) {
        return block instanceof BambooBlock || block instanceof BambooSaplingBlock;
    }

    /** Crops that are not of a shared class: the sweet berry bush (1.14). */
    static boolean isVariantCrop(Block block) {
        return block instanceof BerryBushBlock;
    }

    /**
     * The entities whose saved data 1.14 reads only on its server, so that the studio has the server
     * read it (EntityStudio114.readOnServer): the villager casts its world to {@code ServerWorld} to
     * reset its brain ({@code VillagerEntity.readCustomNbt}), the fox orders target goals that only the
     * server creates ({@code initGoals}; a client fox has none). The 1.16.5 agent reads both on the client.
     */
    static boolean readsDataOnServer(Entity entity) {
        return entity instanceof VillagerEntity || entity instanceof C_39394311;
    }

    /**
     * The values of the variant sources of 1.14 that 1.13 does not have, or null for a source this
     * version does not know: {@code fox_variant} (the fox types, {@code C_39394311.C_42028780}: the
     * name a fox saves under {@code Type}) and {@code panda_gene} (the panda genes,
     * {@code C_93955679.C_94508551}: the name a panda saves under {@code MainGene} and
     * {@code HiddenGene}). Feather does not name these 1.14 classes yet.
     */
    static List<DiscoveredValue> variantValues(String source) {
        List<DiscoveredValue> values = new ArrayList<DiscoveredValue>();
        if ("fox_variant".equals(source)) {
            for (C_39394311.C_42028780 type : C_39394311.C_42028780.values()) {
                values.add(new DiscoveredValue(type.m_77447467(), type.m_77447467()));
            }
            return values;
        } else if ("panda_gene".equals(source)) {
            for (C_93955679.C_94508551 gene : C_93955679.C_94508551.values()) {
                values.add(new DiscoveredValue(gene.m_67134833(), gene.m_67134833()));
            }
            return values;
        }
        return null;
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
    private static final class SingleStateView implements BlockBiomeView {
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
        public Biome getBiome(BlockPos pos) {
            return Biomes.PLAINS;
        }

        @Override
        public int getLight(LightType type, BlockPos pos) {
            return 15;
        }
    }
}
