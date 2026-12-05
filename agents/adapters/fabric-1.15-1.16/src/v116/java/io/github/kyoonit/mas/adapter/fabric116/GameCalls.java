package io.github.kyoonit.mas.adapter.fabric116;

import com.mojang.blaze3d.systems.RenderSystem;
import io.github.kyoonit.mas.bridge.RenderFailure;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.resources.language.ClientLanguage;
import net.minecraft.client.resources.language.LanguageInfo;
import net.minecraft.locale.Language;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LightningBolt;
import net.minecraft.world.entity.animal.horse.Markings;
import net.minecraft.world.entity.animal.horse.Variant;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.GrowingPlantBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;

/**
 * The calls of the shared code that differ between Minecraft 1.15 and 1.16 (D-57), in their 1.16
 * form: source folder {@code v116}, compiled with each 1.16 variant ({@code mc1160}, {@code mc1162});
 * {@code v115} has the 1.15 {@code GameCalls} with the same methods.
 */
public final class GameCalls {
    private GameCalls() {
    }

    /**
     * Loads the game's {@code code} translations from its resources and injects them, as the language
     * manager does, until {@link EnglishNames#close()} injects the previous language again.
     */
    public static EnglishNames englishNames(Minecraft mc, String code) throws RenderFailure {
        LanguageInfo info = mc.getLanguageManager().getLanguage(code);
        if (info == null) {
            throw new RenderFailure("game_error", "the game's resources declare no " + code + " language");
        }
        final Language previous = Language.getInstance();
        final Language english = ClientLanguage.loadFrom(mc.getResourceManager(), Collections.singletonList(info));
        Language.inject(english);
        return new EnglishNames() {
            @Override
            public boolean has(String key) {
                return english.has(key);
            }

            @Override
            public void close() {
                Language.inject(previous);
            }
        };
    }

    /** Creates an entity of {@code type} in {@code level}, as the registry does ({@code null} if it refuses). */
    public static Entity createEntity(EntityType<?> type, Level level) {
        return type.create(level);
    }

    /** Whether {@code entity} is a lightning bolt ({@code LightningBolt} sits in world.entity since 1.16). */
    public static boolean isLightningBolt(Entity entity) {
        return entity instanceof LightningBolt;
    }

    /** Sets the seed of a lightning bolt's shape. */
    public static void setLightningSeed(Entity bolt, long seed) {
        ((LightningBolt) bolt).seed = seed;
    }

    /**
     * Runs {@code draw} as {@code InventoryScreen.renderEntityInInventory} draws its entity: with the
     * "fabulous" graphics setting of 1.16 (shader transparency) treated as "fancy" meanwhile.
     */
    // 1.16 marks its RenderSystem calls deprecated; this is the call the game itself makes.
    @SuppressWarnings("deprecation")
    public static void runAsFancy(Runnable draw) {
        RenderSystem.runAsFancy(draw);
    }

    /**
     * Every horse coat, in the game's order: the value {@code Horse#setVariantAndMarkings} saves under
     * {@code Variant} (colour in the low byte, markings in the next one), and its name
     * ({@code <colour>-<markings>}, the names of the 1.16 enums in lower case).
     */
    public static Map<Integer, String> horseCoats() {
        Map<Integer, String> coats = new LinkedHashMap<>();
        for (Variant color : Variant.values()) {
            for (Markings markings : Markings.values()) {
                int packed = color.getId() & 0xFF | markings.getId() << 8 & 0xFF00;
                coats.put(packed, color.name().toLowerCase(Locale.ROOT) + "-"
                        + markings.name().toLowerCase(Locale.ROOT));
            }
        }
        return coats;
    }

    /**
     * Sets the face culling every render type of 1.16 starts from: on (a type without culling turns it
     * off for its draw and back on after).
     */
    public static void defaultCull() {
        RenderSystem.enableCull();
    }

    /** Whether {@code block} is a growing plant of the nether (weeping and twisting vines, 1.16). */
    public static boolean isGrowingPlant(Block block) {
        return block instanceof GrowingPlantBlock;
    }

    /** Loads {@code tag} into {@code blockEntity}, whose block is {@code state}. */
    public static void loadBlockEntity(BlockEntity blockEntity, BlockState state, CompoundTag tag) {
        blockEntity.load(state, tag);
    }

    /**
     * The level the anger data of a neutral mob is read against. In Minecraft 1.16, the
     * {@code readAdditionalSaveData} of {@code Bee}, {@code IronGolem}, {@code PolarBear}, {@code Wolf},
     * {@code EnderMan} and {@code ZombifiedPiglin} casts the entity's level to {@code ServerLevel}
     * for {@code NeutralMob.readPersistentAngerSaveData}, so the game cannot load any data into such
     * an entity of the client level (the vanilla client never does). The studio creates its entities
     * in the client level and loads variant data into them: for those, the cast receives the
     * integrated server's level of the same dimension, which the anger data reads only to look up
     * an {@code AngryAt} entity (the catalog sets none). Anywhere else, and before the agent is
     * active, the entity's own level is returned unchanged. (1.15 has no persistent anger: its
     * mixins, which call this, are not part of the 1.15 jars.)
     */
    public static Level angerLevel(Level level) {
        if (!AgentHooks.isActive() || !(level instanceof ClientLevel)) {
            return level;
        }
        MinecraftServer server = Minecraft.getInstance().getSingleplayerServer();
        ServerLevel serverLevel = server == null ? null : server.getLevel(level.dimension());
        return serverLevel == null ? level : serverLevel;
    }
}
