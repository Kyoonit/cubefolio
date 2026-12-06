package io.github.kyoonit.mas.adapter.fabric116.render;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import com.mojang.math.Quaternion;
import com.mojang.math.Vector3f;
import io.github.kyoonit.mas.adapter.fabric116.GameCalls;
import io.github.kyoonit.mas.adapter.fabric116.mixin.GuardianAccessor;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.studio.Camera;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.entity.EntityRenderDispatcher;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.Registry;
import net.minecraft.nbt.ByteTag;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtUtils;
import net.minecraft.nbt.Tag;
import net.minecraft.nbt.TagParser;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.boss.enderdragon.EndCrystal;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.entity.decoration.HangingEntity;
import net.minecraft.world.entity.decoration.ItemFrame;
import net.minecraft.world.entity.decoration.Painting;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.entity.monster.Guardian;
import net.minecraft.world.phys.AABB;

/**
 * An entity portrait (RENDERING_GUIDE.md, section 8), drawn by the game's own entity renderer
 * exactly as the inventory screen of Minecraft 1.16.5 draws an entity
 * ({@code InventoryScreen.renderEntityInInventory}).
 *
 * <ul>
 * <li><b>Creation</b>: {@code EntityType#create(Level)} in the studio world, never added to it,
 * never ticked; a fixed negative id keeps it apart from the world's entities; random starting
 * states (lightning bolt shape, end crystal spin, guardian tail sway) are fixed too, so that a
 * portrait is the same on every run, and so are states that follow the clock (primed TNT's fuse,
 * an armor stand's wobble after a hit: D-115).</li>
 * <li><b>Variant data</b>: the {@code nbt} fragments of the entry, parsed by the game's SNBT parser,
 * deep-merged in order into what the entity saves ({@code saveWithoutId}), then loaded back
 * ({@code load}), as the {@code /data merge entity} command does. A load that fails, a fragment the
 * entity does not save back, or a baby fragment that does not make a baby is an {@code unsupported}
 * failure: the variant is never silently dropped. A flag the fragment sets to {@code 0b} and that
 * the entity leaves out of its save counts as saved back, 1.16.5 writing some flags only when they
 * are set ({@code powered} of a creeper, {@code IsBaby} of a piglin or a zoglin).</li>
 * <li><b>Pose</b>: entity yaw 180 (it faces the viewer, as the inventory screen sets the body yaw),
 * head and body aligned, no pitch; no shadow, no hit box; full brightness; partial tick 0 of a never
 * ticked entity (age 0).</li>
 * <li><b>View</b>: orthographic (the canvas projection of {@link GlCanvas}), the inventory's
 * transform (z flipped in the fixed-function model view, then a uniform scale and the model turned
 * upside down in the pose), then {@link Camera#pitchDegrees} about the horizontal screen axis and
 * {@link Camera#yawDegrees} about the entity's vertical axis. The camera orientation given to
 * billboards (fireballs, thrown items, orbs) is the inverse of that view, as the inventory screen
 * gives the inverse of its own tilt ({@code overrideCameraOrientation}). Lighting: the GUI's 3D item
 * lighting, the one in force when the inventory screen draws its entity (1.16.5 has no lighting of
 * its own for it).</li>
 * <li><b>Placement</b>: the scene origin is the centre of the entity's bounding box; the first trial
 * fits the turned box in half the canvas, the model often exceeding its box (wings, tails, the
 * ender dragon's neck); automatic framing then measures the pixels.</li>
 * </ul>
 */
// 1.16.5 marks its fixed-function calls (matrix stack, alpha test, rescaled normals) deprecated;
// they are what the game itself draws with in this version.
@SuppressWarnings("deprecation")
final class EntityScene implements RenderBackend.Prepared, GlCanvas.Scene {
    /** Share of the canvas taken by the turned bounding box in the first trial. */
    private static final float INITIAL_FILL = 0.5F;
    /**
     * The id of every portrait entity: negative, never a world entity's, with room after it for the
     * parts a multi-part entity (ender dragon) numbers after its own id. The same for every job: a
     * renderer may derive a shape from the id (MinecartRenderer's jitter seed), and the same game must
     * draw the same portrait on every run. No entity is added to the world, so nothing looks them up
     * by id.
     */
    private static final int SCENE_ID = -64;
    /** Seed of a lightning bolt's shape ({@code LightningBolt#seed}): any fixed value. */
    private static final long LIGHTNING_SEED = 0L;
    /**
     * What a lightning bolt draws, its box being empty: LightningBoltRenderer stacks 8 segments of 16
     * blocks from the entity's feet, each drifting sideways by a few blocks. Only the first trial and
     * the scene's origin use it; the framing measures the pixels.
     */
    private static final AABB LIGHTNING_DRAWN = new AABB(-8.0, 0.0, -8.0, 8.0, 128.0, 8.0);
    /** The entity's yaw: facing the viewer (north, towards the camera of the inventory screen). */
    private static final float FACING_VIEWER = 180.0F;
    /**
     * Primed TNT's fuse. Made by its type, it has 80, lit this tick: TntRenderer draws it under its
     * white flash while {@code fuse / 5} is even, and swells it while {@code fuse - partialTick + 1} is
     * under 10. 75 is drawn plain and unswollen at any partial tick (75 / 5 = 15, odd), the value of
     * every Fabric family.
     */
    private static final int PRIMED_TNT_FUSE = 75;
    /**
     * An armor stand wobbles while the game time of its level minus the time of its last hit, plus the
     * partial tick, is under 5 ({@code ArmorStandRenderer.setupRotations}): its last hit is set 5 ticks
     * before the game time of each drawing, so that it is at rest whatever the studio world's age.
     */
    private static final long ARMOR_STAND_AT_REST = 5L;

    private final Entity entity;
    private final EntityRenderDispatcher dispatcher;
    private final Quaternion rotation;
    private final Quaternion cameraOrientation;
    private final float centerX;
    private final float centerY;
    private final float centerZ;
    private final Placement initial;

    private EntityScene(Entity entity, EntityRenderDispatcher dispatcher, Camera view) {
        this.entity = entity;
        this.dispatcher = dispatcher;
        // Entity coordinates: x east, y up, z south. Yaw first (about the entity's own vertical axis),
        // then the view tilt about the horizontal screen axis.
        Quaternion yaw = Vector3f.YP.rotationDegrees(view.yawDegrees);
        Quaternion turn = Vector3f.XP.rotationDegrees(-view.pitchDegrees);
        turn.mul(yaw);
        // The inventory screen's transform: the GUI y axis points down, the model is turned upside down.
        this.rotation = Vector3f.ZP.rotationDegrees(180.0F);
        this.rotation.mul(turn);
        this.cameraOrientation = turn.copy();
        this.cameraOrientation.conj();
        AABB box = GameCalls.isLightningBolt(entity) ? LIGHTNING_DRAWN
                : entity.getBoundingBox().move(entity.position().reverse());
        this.centerX = (float) (box.minX + box.maxX) / 2.0F;
        this.centerY = (float) (box.minY + box.maxY) / 2.0F;
        this.centerZ = (float) (box.minZ + box.maxZ) / 2.0F;
        float extentX = 0.0F;
        float extentY = 0.0F;
        for (int i = 0; i < 8; i++) {
            Vector3f corner = new Vector3f((float) ((i & 1) == 0 ? box.minX : box.maxX) - centerX,
                    (float) ((i & 2) == 0 ? box.minY : box.maxY) - centerY,
                    (float) ((i & 4) == 0 ? box.minZ : box.maxZ) - centerZ);
            corner.transform(turn);
            extentX = Math.max(extentX, 2.0F * Math.abs(corner.x()));
            extentY = Math.max(extentY, 2.0F * Math.abs(corner.y()));
        }
        // An entity without a box (an area effect cloud of radius 0) is tried at one block.
        float extent = Math.max(extentX, extentY);
        this.initial = new Placement(INITIAL_FILL / (extent > 0.01F ? extent : 1.0F), 0.0F, 0.0F);
    }

    /**
     * Creates the entity of {@code target} ({@code data}: {@code type}, {@code nbt}, {@code baby}, as
     * agents/common's {@code EntityEntries} wrote it), applies its variant and sets the standard pose.
     */
    static EntityScene create(RenderTarget target) throws RenderFailure {
        Minecraft mc = Minecraft.getInstance();
        ClientLevel level = mc.level;
        String typeId = target.data.has("type") ? target.data.get("type").getAsString() : target.id;
        ResourceLocation name = ResourceLocation.tryParse(typeId);
        EntityType<?> type = name == null ? null : Registry.ENTITY_TYPE.getOptional(name).orElse(null);
        if (type == null) {
            throw new RenderFailure("unknown_target", "no entity type " + typeId + " in this version");
        }
        if (type == EntityType.PLAYER) {
            throw new RenderFailure("unsupported", "the player is not created from the entity registry "
                    + "(it needs a connection and a profile)");
        }
        Entity entity;
        try {
            entity = GameCalls.createEntity(type, level);
        } catch (RuntimeException failure) {
            throw new RenderFailure("unsupported", "the game cannot create " + typeId + " on the client: " + failure,
                    failure);
        }
        if (entity == null) {
            throw new RenderFailure("unsupported", "the game refused to create " + typeId);
        }
        boolean done = false;
        try {
            entity.setId(SCENE_ID);
            faceViewer(entity, typeId);
            apply(entity, typeId, fragments(target.data), target.data.has("baby")
                    && target.data.get("baby").getAsBoolean());
            if (entity instanceof Painting) {
                // From 1.16.2 a painting's load sets its direction through setDirection, which sizes
                // its box to the motive; before (1.15 to 1.16.1) the load sets the field alone and
                // the box stays the half-block of a new entity, which frames the portrait
                // differently. Placing it again at its own block makes the game recompute the box
                // from its motive and facing in every version (identical where the load did it).
                BlockPos at = ((Painting) entity).getPos();
                entity.setPos(at.getX(), at.getY(), at.getZ());
            }
            pose(entity);
            if (GameCalls.isLightningBolt(entity)) {
                // The bolt's shape comes from a seed drawn at random when it is created: fixed, so
                // that the same game draws the same portrait on every run.
                GameCalls.setLightningSeed(entity, LIGHTNING_SEED);
            } else if (entity instanceof EndCrystal) {
                // Its spin and bob start at a random time: instant 0.
                ((EndCrystal) entity).time = 0;
            } else if (entity instanceof Guardian) {
                // A guardian's tail starts its sway at a random phase (its constructor): phase 0. Its
                // eye, which follows the camera entity, is fixed by GuardianEyeMixin (D-163).
                ((GuardianAccessor) entity).mas$setTailAnimation(0.0F);
                ((GuardianAccessor) entity).mas$setTailAnimationO(0.0F);
            } else if (entity instanceof PrimedTnt) {
                ((PrimedTnt) entity).setFuse(PRIMED_TNT_FUSE);
            }
            EntityScene scene = new EntityScene(entity, mc.getEntityRenderDispatcher(), target.camera);
            done = true;
            return scene;
        } finally {
            if (!done) {
                discard(entity);
            }
        }
    }

    private static List<String> fragments(JsonObject data) throws RenderFailure {
        List<String> fragments = new ArrayList<>();
        JsonElement nbt = data.get("nbt");
        if (nbt == null || nbt.isJsonNull()) {
            return fragments;
        }
        if (!nbt.isJsonArray()) {
            throw new RenderFailure("unknown_target", "data.nbt is not a list of SNBT fragments");
        }
        for (JsonElement fragment : (JsonArray) nbt) {
            fragments.add(fragment.getAsString());
        }
        return fragments;
    }

    /**
     * Save, deep-merge the fragments in order, load (the {@code /data merge entity} path), then checks
     * that the entity saves back every fragment but the baby one, and that a baby is a baby (a living
     * entity on the client reports its age as -1 or 1, never the value it was given).
     */
    private static void apply(Entity entity, String typeId, List<String> fragments, boolean baby) throws RenderFailure {
        if (fragments.isEmpty()) {
            return;
        }
        List<CompoundTag> parsed = new ArrayList<>();
        for (String fragment : fragments) {
            try {
                parsed.add(TagParser.parseTag(fragment));
            } catch (CommandSyntaxException failure) {
                throw new RenderFailure("unknown_target", typeId + ": the game cannot read the SNBT fragment "
                        + fragment + ": " + failure.getMessage(), failure);
            }
        }
        CompoundTag merged = entity.saveWithoutId(new CompoundTag());
        for (CompoundTag fragment : parsed) {
            merged.merge(fragment);
        }
        try {
            entity.load(merged);
        } catch (RuntimeException failure) {
            throw new RenderFailure("unsupported", typeId + ": the game failed to load the variant " + fragments
                    + ": " + failure, failure);
        }
        CompoundTag saved = entity.saveWithoutId(new CompoundTag());
        int variantFragments = baby ? parsed.size() - 1 : parsed.size();
        for (int i = 0; i < variantFragments; i++) {
            if (!savedBack(parsed.get(i), saved)) {
                throw new RenderFailure("unsupported", typeId + ": the game ignored the variant data "
                        + fragments.get(i) + " (the entity does not save it back)");
            }
        }
        if (baby && !(entity instanceof LivingEntity && ((LivingEntity) entity).isBaby())) {
            throw new RenderFailure("unsupported", typeId + ": the baby data " + fragments.get(fragments.size() - 1)
                    + " does not make a baby");
        }
    }

    /**
     * Whether {@code saved} holds {@code fragment}: the game's own comparison (a list in the fragment
     * being a part of the saved one), after leaving out the top-level {@code 0b} flags the entity does
     * not write at all.
     */
    private static boolean savedBack(CompoundTag fragment, CompoundTag saved) {
        CompoundTag expected = fragment.copy();
        for (String key : new ArrayList<>(expected.getAllKeys())) {
            Tag value = expected.get(key);
            if (!saved.contains(key) && value instanceof ByteTag && ((ByteTag) value).getAsByte() == 0) {
                expected.remove(key);
            }
        }
        return NbtUtils.compareNbt(expected, saved, true);
    }

    /**
     * A hanging entity (painting, item frame) is drawn by its renderer from its attachment direction,
     * not from its yaw, and a new one faces south: it is turned to face north, as the other entities
     * do with yaw 180, by the direction it saves through the same save and load as the variant data.
     * Both save it under {@code Facing}: a painting as a horizontal index ({@code get2DDataValue}),
     * an item frame as a direction index ({@code get3DDataValue}). A leash knot is a hanging entity
     * in this version but has no attachment direction ({@code setDirection} does nothing, it saves
     * none) and its renderer ignores it: it is drawn as it is.
     */
    private static void faceViewer(Entity entity, String typeId) throws RenderFailure {
        if (!(entity instanceof Painting || entity instanceof ItemFrame)
                || ((HangingEntity) entity).getDirection() == Direction.NORTH) {
            return;
        }
        HangingEntity hanging = (HangingEntity) entity;
        CompoundTag saved = entity.saveWithoutId(new CompoundTag());
        saved.putByte("Facing", (byte) (entity instanceof Painting ? Direction.NORTH.get2DDataValue()
                : Direction.NORTH.get3DDataValue()));
        try {
            entity.load(saved);
        } catch (RuntimeException failure) {
            throw new RenderFailure("unsupported", typeId + ": the game failed to turn the hanging entity to face "
                    + "the viewer: " + failure, failure);
        }
        if (hanging.getDirection() != Direction.NORTH) {
            throw new RenderFailure("unsupported", typeId + ": the game did not turn the hanging entity to face the "
                    + "viewer (" + hanging.getDirection() + ")");
        }
    }

    /** Facing the viewer as in the inventory screen (body yaw 180), head and body aligned, no pitch. */
    private static void pose(Entity entity) {
        entity.yRot = FACING_VIEWER;
        entity.yRotO = FACING_VIEWER;
        entity.xRot = 0.0F;
        entity.xRotO = 0.0F;
        if (entity instanceof LivingEntity) {
            LivingEntity living = (LivingEntity) entity;
            living.yBodyRot = FACING_VIEWER;
            living.yBodyRotO = FACING_VIEWER;
            living.yHeadRot = FACING_VIEWER;
            living.yHeadRotO = FACING_VIEWER;
        }
    }

    @Override
    public Placement initialPlacement() {
        return initial;
    }

    @Override
    public void light() {
        Lighting.setupFor3DItems();
    }

    /**
     * Never: an entity drawing an enchanted item (thrown bottle o' enchanting, enchanted trident)
     * keeps the glint the game draws, at instant 0 (GlintTimeMixin), so that the black and white
     * passes and every run show the same pixels.
     */
    @Override
    public boolean glintOff() {
        return false;
    }

    @Override
    public void draw(PoseStack pose, MultiBufferSource.BufferSource buffers, int canvas, Placement placement) {
        float scale = placement.unit * canvas;
        // InventoryScreen.renderEntityInInventory: translation and the z flip in the fixed-function
        // model view (kept by the canvas until its buffers are drawn), scale and turn in the pose.
        RenderSystem.translatef(canvas / 2.0F + placement.offsetX * canvas,
                canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        RenderSystem.scalef(1.0F, 1.0F, -1.0F);
        pose.pushPose();
        pose.scale(scale, scale, scale);
        pose.mulPose(rotation);
        pose.translate(-centerX, -centerY, -centerZ);
        Quaternion previousOrientation = dispatcher.cameraOrientation();
        boolean hitBoxes = dispatcher.shouldRenderHitBoxes();
        dispatcher.overrideCameraOrientation(cameraOrientation.copy());
        dispatcher.setRenderShadow(false);
        dispatcher.setRenderHitBoxes(false);
        if (entity instanceof ArmorStand) {
            // At rest (ARMOR_STAND_AT_REST), against the game time the renderer reads in this drawing.
            ((ArmorStand) entity).lastHit = entity.level.getGameTime() - ARMOR_STAND_AT_REST;
        }
        try {
            // As the level renderer: a non-living entity is turned by the yaw given here.
            GameCalls.runAsFancy(() -> dispatcher.render(entity, 0.0, 0.0, 0.0, FACING_VIEWER, 0.0F, pose, buffers,
                    GameFacts.FULL_BRIGHT));
        } finally {
            dispatcher.setRenderShadow(true);
            dispatcher.setRenderHitBoxes(hitBoxes);
            if (previousOrientation != null) {
                dispatcher.overrideCameraOrientation(previousOrientation);
            }
            pose.popPose();
        }
    }

    /** Drops the entity: it was never added to the studio world, which stays empty. */
    void release() {
        discard(entity);
    }

    private static void discard(Entity entity) {
        try {
            entity.remove();
        } catch (RuntimeException ignored) {
            // The entity is not in any level: nothing else holds it.
        }
    }
}
