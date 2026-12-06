package io.github.kyoonit.mas.adapter.fabric116;

import com.mojang.blaze3d.systems.RenderSystem;
import io.github.kyoonit.mas.adapter.fabric116.mixin.LanguageAccessor;
import io.github.kyoonit.mas.bridge.RenderFailure;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import net.minecraft.client.Minecraft;
import net.minecraft.client.resources.language.Locale;
import net.minecraft.locale.Language;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.global.LightningBolt;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.KelpBlock;
import net.minecraft.world.level.block.KelpPlantBlock;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;

/**
 * The calls of the shared code that differ between Minecraft 1.15 and 1.16 (D-57), in their 1.15
 * form: source folder {@code v115}, compiled with each 1.15 variant ({@code mc1150}, {@code mc1152});
 * {@code src/v116} has the 1.16 {@code GameCalls} with the same methods (wave U5, found by compiling
 * against 1.15.2).
 */
public final class GameCalls {
    /** The colours of a horse coat, in the order of {@code Horse.VARIANT_TEXTURES} (1.15 has no enum). */
    private static final String[] HORSE_COLOURS = {"white", "creamy", "chestnut", "brown", "black", "gray",
        "darkbrown"};
    /** The markings of a horse coat, in the order of {@code Horse.MARKING_TEXTURES}. */
    private static final String[] HORSE_MARKINGS = {"none", "white", "white_field", "white_dots", "black_dots"};

    private GameCalls() {
    }

    /**
     * Loads the game's {@code code} translations from its resources into a {@code Locale} and forces
     * them into the game's single {@code Language} (which every text component reads), as the language
     * manager does after a reload, until {@link EnglishNames#close()} forces the previous data again.
     */
    public static EnglishNames englishNames(Minecraft mc, String code) throws RenderFailure {
        if (mc.getLanguageManager().getLanguage(code) == null) {
            throw new RenderFailure("game_error", "the game's resources declare no " + code + " language");
        }
        final StudioLocale english = new StudioLocale();
        english.loadFrom(mc.getResourceManager(), Collections.singletonList(code));
        final Map<String, String> previous = new HashMap<>(((LanguageAccessor) Language.getInstance()).mas$storage());
        Language.forceData(english.translations());
        return new EnglishNames() {
            @Override
            public boolean has(String key) {
                return english.has(key);
            }

            @Override
            public void close() {
                Language.forceData(previous);
            }
        };
    }

    /**
     * Creates an entity of {@code type} in {@code level}, as the registry does ({@code null} if it
     * refuses). In 1.15 the lightning bolt is a global entity that the registry does not create: it is
     * created as the client creates one from its packet ({@code ClientPacketListener.handleAddGlobalEntity},
     * at the origin, not visual only).
     */
    public static Entity createEntity(EntityType<?> type, Level level) {
        if (type == EntityType.LIGHTNING_BOLT) {
            return new LightningBolt(level, 0.0, 0.0, 0.0, false);
        }
        return type.create(level);
    }

    /** Whether {@code entity} is a lightning bolt ({@code LightningBolt} sits in world.entity.global in 1.15). */
    public static boolean isLightningBolt(Entity entity) {
        return entity instanceof LightningBolt;
    }

    /** Sets the seed of a lightning bolt's shape. */
    public static void setLightningSeed(Entity bolt, long seed) {
        ((LightningBolt) bolt).seed = seed;
    }

    /**
     * Runs {@code draw}: 1.15 has no "fabulous" graphics setting, and its inventory screen draws its
     * entity directly.
     */
    public static void runAsFancy(Runnable draw) {
        draw.run();
    }

    /**
     * Every horse coat, in the game's order: the value {@code Horse#setVariant} saves under
     * {@code Variant} (colour in the low byte, markings in the next one, as in 1.16), and its name
     * ({@code <colour>-<markings>}, the names 1.16 gives the same coats).
     */
    public static Map<Integer, String> horseCoats() {
        Map<Integer, String> coats = new LinkedHashMap<>();
        for (int color = 0; color < HORSE_COLOURS.length; color++) {
            for (int markings = 0; markings < HORSE_MARKINGS.length; markings++) {
                coats.put(color & 0xFF | markings << 8 & 0xFF00, HORSE_COLOURS[color] + "-" + HORSE_MARKINGS[markings]);
            }
        }
        return coats;
    }

    /**
     * Sets the face culling every render type of 1.15 starts from: off. A 1.15 type with culling turns
     * it on for its draw and back off after, and a type without culling ({@code entityCutoutNoCull}, the
     * models of most entities and of the skulls) does nothing: left on, culling dropped faces of the
     * mirrored inventory transform (chicken and parrot legs, bat head, fish fins; wave U5, found by
     * logging the GL state of the draw: {@code CullStateShard} is inverted between 1.15.2 and 1.16).
     */
    public static void defaultCull() {
        RenderSystem.disableCull();
    }

    /** Whether {@code block} is kelp, the plant 1.16 made a {@code GrowingPlantBlock}. */
    public static boolean isGrowingPlant(Block block) {
        return block instanceof KelpBlock || block instanceof KelpPlantBlock;
    }

    /** Loads {@code tag} into {@code blockEntity} (1.15 does not pass the block state). */
    public static void loadBlockEntity(BlockEntity blockEntity, BlockState state, CompoundTag tag) {
        blockEntity.load(tag);
    }

    /** A {@code Locale} that gives its translations ({@code storage} is protected). */
    private static final class StudioLocale extends Locale {
        Map<String, String> translations() {
            return storage;
        }
    }
}
