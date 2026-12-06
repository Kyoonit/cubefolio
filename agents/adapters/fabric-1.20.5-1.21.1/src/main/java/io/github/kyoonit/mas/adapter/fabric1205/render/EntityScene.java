package io.github.kyoonit.mas.adapter.fabric1205.render;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import io.github.kyoonit.mas.adapter.fabric1205.mixin.DisplayAccessor;
import io.github.kyoonit.mas.adapter.fabric1205.mixin.GuardianAccessor;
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
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.ByteTag;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtUtils;
import net.minecraft.nbt.TagParser;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.Display;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.LightningBolt;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.boss.enderdragon.EndCrystal;
import net.minecraft.world.entity.decoration.ArmorStand;
import net.minecraft.world.entity.decoration.HangingEntity;
import net.minecraft.world.entity.decoration.LeashFenceKnotEntity;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.entity.monster.Guardian;
import net.minecraft.world.phys.AABB;
import org.joml.Quaternionf;
import org.joml.Vector3f;

/**
 * An entity portrait (RENDERING_GUIDE.md, section 8), drawn by the game's own entity renderer
 * exactly as the inventory screen of Minecraft 1.20.5 to 1.21.1 draws an entity
 * ({@code InventoryScreen.renderEntityInInventory}).
 *
 * <ul>
 * <li><b>Creation</b>: {@code EntityType#create(Level)} in the studio world, never added to it,
 * never ticked (but for a display entity's one client tick that builds its render state); a fixed
 * negative id keeps it apart from the world's entities; random starting states (lightning bolt
 * shape, end crystal spin, guardian tail sway) are fixed too, so that a portrait is the same on every
 * run; so are states the game takes from the world's clock or a new entity's timer (D-115): a primed
 * TNT's fuse ({@link #TNT_FUSE_PLAIN}), an armor stand's last hit ({@link #ARMOR_STAND_LAST_HIT}).</li>
 * <li><b>Variant data</b>: the {@code nbt} fragments of the entry, parsed by the game's SNBT parser,
 * deep-merged in order into what the entity saves ({@code saveWithoutId}), then loaded back
 * ({@code load}), as the {@code /data merge entity} command does. A load that fails, a fragment the
 * entity does not save back, or a baby fragment that does not make a baby is an {@code unsupported}
 * failure: the variant is never silently dropped. One reading of "saves back" is specific to
 * these versions, as to 1.20.1: a flag the fragment sets to {@code 0b} and that the entity leaves out
 * of its save counts as saved back, the game writing some flags only when they are set
 * ({@code powered} of a creeper, {@code IsBaby} of a piglin).</li>
 * <li><b>Pose</b>: entity yaw 180 (it faces the viewer, as the inventory screen sets the body yaw),
 * head and body aligned, no pitch; no shadow, no hit box; full brightness; partial tick 0 of a never
 * ticked entity (age 0).</li>
 * <li><b>View</b>: orthographic (the canvas projection of {@link GlCanvas}), the inventory's
 * transform (scale with z flipped, then turned upside down), then {@link Camera#pitchDegrees} about
 * the horizontal screen axis and {@link Camera#yawDegrees} about the entity's vertical axis. The
 * camera orientation given to billboards (fireballs, thrown items, orbs) is the one the inventory
 * screen of the version gives ({@link InventoryCamera}, a source variant: the inverse of the view,
 * followed by half a turn about y since 1.21). Lighting {@code setupForEntityInInventory}.</li>
 * <li><b>Placement</b>: the scene origin is the centre of the entity's bounding box; the first trial
 * fits the turned box in half the canvas, the model often exceeding its box (wings, tails, the
 * ender dragon's neck); automatic framing then measures the pixels.</li>
 * </ul>
 */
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
     * The fuse of a primed TNT portrait. TntRenderer draws the block under the white flash when
     * {@code fuse / 5 % 2 == 0} (int) and swells it while {@code fuse - partialTick + 1 < 10}; a new
     * entity's 80 is flashed. 75: 15 once divided by 5 (odd: plain), 75 to 76 with the partial tick
     * (no swell): the plain block, as the legacy families draw it (79 there, D-115).
     */
    private static final int TNT_FUSE_PLAIN = 75;
    /**
     * An armor stand wobbles while the level's game time minus its last hit, plus the partial tick, is
     * under 5 ({@code ArmorStandRenderer.setupRotations}); a new stand's last hit is 0, so it would
     * wobble in a studio world younger than 5 ticks. A last hit 5 ticks before the world's first
     * tick leaves it at rest at every game time.
     */
    private static final long ARMOR_STAND_LAST_HIT = -5L;

    private final Entity entity;
    private final EntityRenderDispatcher dispatcher;
    private final Quaternionf rotation;
    private final Quaternionf cameraOrientation;
    private final Vector3f center;
    private final Placement initial;

    private EntityScene(Entity entity, EntityRenderDispatcher dispatcher, Camera view) {
        this.entity = entity;
        this.dispatcher = dispatcher;
        // Entity coordinates: x east, y up, z south. Yaw first (about the entity's own vertical axis),
        // then the view tilt about the horizontal screen axis.
        Quaternionf yaw = new Quaternionf().rotateY((float) Math.toRadians(view.yawDegrees));
        Quaternionf tilt = new Quaternionf().rotateX((float) Math.toRadians(-view.pitchDegrees));
        Quaternionf turn = new Quaternionf(tilt).mul(yaw);
        // The inventory screen's transform: the GUI y axis points down, the model is turned upside down.
        this.rotation = new Quaternionf().rotateZ((float) Math.PI).mul(turn);
        // InventoryScreen.renderEntityInInventory: the inverse of its tilt, plus a half turn about y
        // since 1.21 (source variants).
        this.cameraOrientation = InventoryCamera.orientation(turn);
        AABB box = entity instanceof LightningBolt ? LIGHTNING_DRAWN
                : entity.getBoundingBox().move(entity.position().reverse());
        this.center = new Vector3f((float) (box.minX + box.maxX) / 2.0F, (float) (box.minY + box.maxY) / 2.0F,
                (float) (box.minZ + box.maxZ) / 2.0F);
        float extentX = 0.0F;
        float extentY = 0.0F;
        Vector3f corner = new Vector3f();
        for (int i = 0; i < 8; i++) {
            corner.set((float) ((i & 1) == 0 ? box.minX : box.maxX) - center.x,
                    (float) ((i & 2) == 0 ? box.minY : box.maxY) - center.y,
                    (float) ((i & 4) == 0 ? box.minZ : box.maxZ) - center.z);
            turn.transform(corner);
            extentX = Math.max(extentX, 2.0F * Math.abs(corner.x));
            extentY = Math.max(extentY, 2.0F * Math.abs(corner.y));
        }
        // An entity without a box (marker, interaction of size 0) is tried at one block.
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
        EntityType<?> type = name == null ? null : BuiltInRegistries.ENTITY_TYPE.getOptional(name).orElse(null);
        if (type == null) {
            throw new RenderFailure("unknown_target", "no entity type " + typeId + " in this version");
        }
        if (type == EntityType.PLAYER) {
            throw new RenderFailure("unsupported", "the player is not created from the entity registry "
                    + "(it needs a connection and a profile)");
        }
        if (!type.isEnabled(level.enabledFeatures())) {
            throw new RenderFailure("unsupported", typeId + " needs a feature flag the studio world does not enable");
        }
        Entity entity;
        try {
            entity = type.create(level);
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
            pose(entity);
            if (entity instanceof LightningBolt bolt) {
                // The bolt's shape comes from a seed drawn at random when it is created: fixed, so
                // that the same game draws the same portrait on every run.
                bolt.seed = LIGHTNING_SEED;
            } else if (entity instanceof EndCrystal crystal) {
                // Its spin and bob start at a random time: instant 0.
                crystal.time = 0;
            } else if (entity instanceof Guardian guardian) {
                // A guardian's tail starts its sway at a random phase (its constructor): phase 0.
                ((GuardianAccessor) guardian).mas$setTailAnimation(0.0F);
                ((GuardianAccessor) guardian).mas$setTailAnimationO(0.0F);
            } else if (entity instanceof PrimedTnt tnt) {
                // A new primed TNT's fuse (80) is drawn under the white flash: the plain block.
                tnt.setFuse(TNT_FUSE_PLAIN);
            } else if (entity instanceof ArmorStand stand) {
                stand.lastHit = ARMOR_STAND_LAST_HIT;
            } else if (entity instanceof Display display) {
                buildDisplayState(display, typeId);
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
        if (baby && !(entity instanceof LivingEntity living && living.isBaby())) {
            throw new RenderFailure("unsupported", typeId + ": the baby data " + fragments.get(fragments.size() - 1)
                    + " does not make a baby");
        }
    }

    /**
     * Whether {@code saved} holds {@code fragment}: the game's own comparison (a list in the fragment
     * being a part of the saved one), after leaving out the top-level {@code 0b} flags the entity does
     * not write at all (the game writes {@code powered} and {@code IsBaby} only when they are set).
     */
    private static boolean savedBack(CompoundTag fragment, CompoundTag saved) {
        CompoundTag expected = fragment.copy();
        for (String key : new ArrayList<>(expected.getAllKeys())) {
            if (!saved.contains(key) && expected.get(key) instanceof ByteTag flag && flag.getAsByte() == 0) {
                expected.remove(key);
            }
        }
        return NbtUtils.compareNbt(expected, saved, true);
    }

    /**
     * A hanging entity (painting, item frame) is drawn by its renderer from its attachment direction,
     * not from its yaw, and a new one faces south: it is turned to face north, as the other entities
     * do with yaw 180, by the direction it saves ({@code facing} of a painting, {@code Facing} of an
     * item frame) through the same save and load as the variant data. A leash knot is a hanging
     * entity in this version but has no attachment direction ({@code setDirection} does nothing, it
     * saves none) and its renderer ignores it: it is drawn as it is.
     */
    private static void faceViewer(Entity entity, String typeId) throws RenderFailure {
        if (!(entity instanceof HangingEntity hanging) || entity instanceof LeashFenceKnotEntity
                || hanging.getDirection() == Direction.NORTH) {
            return;
        }
        CompoundTag saved = entity.saveWithoutId(new CompoundTag());
        if (saved.contains("facing")) {
            saved.putByte("facing", (byte) Direction.NORTH.get2DDataValue());
        } else if (saved.contains("Facing")) {
            saved.putByte("Facing", (byte) Direction.NORTH.get3DDataValue());
        }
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

    /**
     * A display entity draws from a render state ({@code Display#renderState} and its block, item or
     * text part) that only its client tick builds, once its data has changed: the game marks it in
     * {@code onSyncedDataUpdated} when the server sends the entity's data. A portrait entity is never
     * sent any, so DisplayRenderer would draw nothing. The mark is set and the game's own tick run
     * once: it builds the state from the entity's data, nothing else (no vehicle, no position target).
     */
    private static void buildDisplayState(Display display, String typeId) throws RenderFailure {
        ((DisplayAccessor) display).mas$setUpdateRenderState(true);
        display.tick();
        if (display.renderState() == null) {
            throw new RenderFailure("unsupported", typeId + ": the game's client tick did not build the display "
                    + "entity's render state");
        }
    }

    /** Facing the viewer as in the inventory screen (body yaw 180), head and body aligned, no pitch. */
    private static void pose(Entity entity) {
        entity.setYRot(FACING_VIEWER);
        entity.yRotO = FACING_VIEWER;
        entity.setXRot(0.0F);
        entity.xRotO = 0.0F;
        if (entity instanceof LivingEntity living) {
            living.setYBodyRot(FACING_VIEWER);
            living.yBodyRotO = FACING_VIEWER;
            living.setYHeadRot(FACING_VIEWER);
            living.yHeadRotO = FACING_VIEWER;
        }
    }

    @Override
    public Placement initialPlacement() {
        return initial;
    }

    @Override
    public void light() {
        Lighting.setupForEntityInInventory();
    }

    /**
     * Always: an entity drawing an enchanted item (thrown bottle o' enchanting, enchanted trident)
     * keeps the glint the game draws, at instant 0, so that the black and white passes and every run
     * show the same pixels.
     */
    @Override
    public boolean glintFrozen() {
        return true;
    }

    @Override
    public boolean glintOff() {
        return false;
    }

    /** {@code RenderSystem.runAsFancy} is deprecated but is what the inventory screen calls. */
    @SuppressWarnings("deprecation")
    @Override
    public void draw(PoseStack pose, MultiBufferSource.BufferSource buffers, int canvas, Placement placement) {
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        // InventoryScreen.renderEntityInInventory: z is flipped for the GUI depth.
        pose.scale(scale, scale, -scale);
        pose.mulPose(new Quaternionf(rotation));
        pose.translate(-center.x, -center.y, -center.z);
        Quaternionf previousOrientation = dispatcher.cameraOrientation();
        boolean hitBoxes = dispatcher.shouldRenderHitBoxes();
        dispatcher.overrideCameraOrientation(new Quaternionf(cameraOrientation));
        dispatcher.setRenderShadow(false);
        dispatcher.setRenderHitBoxes(false);
        try {
            // As the level renderer: a non-living entity is turned by the yaw given here.
            RenderSystem.runAsFancy(() -> dispatcher.render(entity, 0.0, 0.0, 0.0, FACING_VIEWER, 0.0F, pose, buffers,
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
            entity.discard();
        } catch (RuntimeException ignored) {
            // The entity is not in any level: nothing else holds it.
        }
    }
}
