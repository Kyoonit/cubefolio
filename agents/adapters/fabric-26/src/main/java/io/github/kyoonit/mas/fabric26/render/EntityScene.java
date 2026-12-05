package io.github.kyoonit.mas.fabric26.render;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderBackend;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.fabric26.AgentHooks;
import io.github.kyoonit.mas.fabric26.mixin.DisplayAccessor;
import io.github.kyoonit.mas.studio.Camera;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.SubmitNodeStorage;
import net.minecraft.client.renderer.entity.EntityRenderDispatcher;
import net.minecraft.client.renderer.entity.EntityRenderer;
import net.minecraft.client.renderer.entity.state.ArmorStandRenderState;
import net.minecraft.client.renderer.entity.state.EntityRenderState;
import net.minecraft.client.renderer.entity.state.GuardianRenderState;
import net.minecraft.client.renderer.entity.state.LivingEntityRenderState;
import net.minecraft.client.renderer.state.level.CameraRenderState;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtUtils;
import net.minecraft.nbt.TagParser;
import net.minecraft.resources.Identifier;
import net.minecraft.util.ProblemReporter;
import net.minecraft.world.entity.Display;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntitySpawnReason;
import net.minecraft.world.entity.EntitySpawnRequest;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.EntityTypes;
import net.minecraft.world.entity.LightningBolt;
import net.minecraft.world.entity.boss.enderdragon.EndCrystal;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.decoration.HangingEntity;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.level.storage.TagValueInput;
import net.minecraft.world.level.storage.TagValueOutput;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.Vec3;
import org.joml.Quaternionf;
import org.joml.Vector3f;

/**
 * An entity portrait (RENDERING_GUIDE.md, section 8; wave 04, section 6.3), drawn by the game's own
 * entity renderer exactly as its inventory screen draws an entity (InventoryScreen
 * {@code extractEntityInInventoryFollowsMouse} then {@code GuiEntityRenderer#renderToTexture}).
 *
 * <ul>
 * <li><b>Creation</b>: {@code EntityType#create} with a {@code COMMAND} spawn request that ignores the
 * spawn checks (peaceful difficulty), in the studio world but never added to it, never ticked (but
 * for a display entity's one client tick that builds its render state); a fixed negative id keeps it
 * apart from the world's entities; a random shape seed (lightning bolt) is fixed too, so that a
 * portrait is the same on every run.</li>
 * <li><b>Variant data</b>: the {@code nbt} fragments of the entry, parsed by the game's SNBT parser,
 * deep-merged in order into what the entity saves ({@code saveWithoutId}), then loaded back
 * ({@code load}) through the game's {@code TagValueOutput}/{@code TagValueInput}, as the
 * {@code /data merge entity} command does. A problem reported by the load, a fragment the entity
 * does not save back, or a baby fragment that does not make a baby is an {@code unsupported}
 * failure: the variant is never silently dropped.</li>
 * <li><b>Pose</b>: entity yaw 180 (it faces the viewer, as the inventory screen sets the body yaw),
 * head and body aligned, no pitch; render state without shadow, outline, name tag, score, leash or
 * fire, at full brightness (also the light the renderers read from the level themselves: a
 * painting's blocks, a falling block's model, {@code LevelLightMixin}), with the scale attribute
 * removed as the inventory screen does; age 0 (partial tick 0 of a never ticked entity). States the
 * game takes from the world's clock or a new entity's timer are fixed (D-115): a primed TNT's fuse
 * ({@link #TNT_FUSE_PLAIN}), an armor stand's hit wobble ({@link #ARMOR_STAND_AT_REST}).</li>
 * <li><b>View</b>: orthographic (the canvas projection of {@link GpuCanvas}), the inventory's
 * upside-down GUI transform, then {@link Camera#pitchDegrees} about the horizontal screen axis and
 * {@link Camera#yawDegrees} about the entity's vertical axis; the camera orientation given to
 * billboards (fireballs, thrown items, orbs) is the inverse of that view, as the game's GUI entity
 * renderer does for its overridden camera angle. Lighting {@code ENTITY_IN_UI}.</li>
 * <li><b>Placement</b>: the scene origin is the centre of the entity's bounding box; the first trial
 * fits the turned box in half the canvas, the model often exceeding its box (wings, tails, the
 * ender dragon's neck); automatic framing then measures the pixels.</li>
 * </ul>
 */
final class EntityScene implements RenderBackend.Prepared, GpuCanvas.Scene {
    /** Share of the canvas taken by the turned bounding box in the first trial. */
    private static final float INITIAL_FILL = 0.5F;
    /**
     * The id of every portrait entity: negative, never a world entity's, with room after it for the
     * parts a multi-part entity (ender dragon) numbers after its own id. The same for every job: a
     * renderer may derive a shape from the id (AbstractMinecartRenderer's jitter seed), and the same
     * game must draw the same portrait on every run. No entity is added to the world, so nothing looks
     * them up by id.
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
    /**
     * The fuse of a primed TNT portrait. TntRenderer takes {@code fuse - partialTick + 1} (extraction),
     * draws the block under the white flash when {@code (int) (that / 5) % 2 == 0} ({@code isLit}) and
     * swells it under 10; a new entity's 80 gives 81: flashed. 75 gives 75 to 76 for every partial
     * tick, 15 once divided by 5 (odd: plain) and over 10 (no swell): the plain block, as the legacy
     * families draw it (79 there, D-115).
     */
    private static final int TNT_FUSE_PLAIN = 75;
    /**
     * An armor stand wobbles for 5 ticks after a hit, by the level's game time minus the time of its
     * last hit ({@code ArmorStandRenderer.extractRenderState}, {@code wiggle < 5} in setupRotations): a
     * stand never hit is at rest from that value on, whatever the studio world's game time.
     */
    private static final float ARMOR_STAND_AT_REST = 5.0F;

    private final Entity entity;
    private final EntityRenderDispatcher dispatcher;
    private final EntityRenderState state;
    private final Quaternionf rotation;
    private final CameraRenderState camera = new CameraRenderState();
    private final Vector3f center;
    private final Placement initial;

    private EntityScene(Entity entity, EntityRenderDispatcher dispatcher, EntityRenderState state, Camera view) {
        this.entity = entity;
        this.dispatcher = dispatcher;
        this.state = state;
        // Entity coordinates: x east, y up, z south. Yaw first (about the entity's own vertical axis),
        // then the view tilt about the horizontal screen axis.
        Quaternionf yaw = new Quaternionf().rotateY((float) Math.toRadians(view.yawDegrees));
        Quaternionf tilt = new Quaternionf().rotateX((float) Math.toRadians(-view.pitchDegrees));
        Quaternionf turn = new Quaternionf(tilt).mul(yaw);
        // The inventory screen's transform: the GUI y axis points down, the model is turned upside down.
        this.rotation = new Quaternionf().rotateZ((float) Math.PI).mul(turn);
        this.camera.orientation = turn.conjugate(new Quaternionf()).rotateY((float) Math.PI);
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
        float extent = Math.max(Math.max(extentX, extentY), 0.0F);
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
        Identifier name = Identifier.tryParse(typeId);
        EntityType<?> type = name == null ? null : BuiltInRegistries.ENTITY_TYPE.getOptional(name).orElse(null);
        if (type == null) {
            throw new RenderFailure("unknown_target", "no entity type " + typeId + " in this version");
        }
        if (type == EntityTypes.PLAYER) {
            throw new RenderFailure("unsupported", "the player is not created from the entity registry "
                    + "(it needs a connection and a profile)");
        }
        if (!type.isEnabled(level.enabledFeatures())) {
            throw new RenderFailure("unsupported", typeId + " needs a feature flag the studio world does not enable");
        }
        Entity entity;
        try {
            entity = type.create(level, new EntitySpawnRequest(EntitySpawnReason.COMMAND, true));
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
            } else if (entity instanceof PrimedTnt tnt) {
                // A new primed TNT's fuse (80) is drawn under the white flash: the plain block.
                tnt.setFuse(TNT_FUSE_PLAIN);
            } else if (entity instanceof Display display) {
                buildDisplayState(display, typeId);
            }
            EntityRenderDispatcher dispatcher = mc.getEntityRenderDispatcher();
            EntityRenderer<? super Entity, ?> renderer = dispatcher.getRenderer(entity);
            // Full level light while the state is extracted (LevelLightMixin): a painting reads the
            // light of each of its blocks from the level there, not from lightCoords.
            EntityRenderState state;
            AgentHooks.studioDrawing(true);
            try {
                state = renderer.createRenderState(entity, 0.0F);
            } finally {
                AgentHooks.studioDrawing(false);
            }
            neutral(state);
            EntityScene scene = new EntityScene(entity, dispatcher, state, target.camera);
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
                parsed.add(TagParser.parseCompoundFully(fragment));
            } catch (CommandSyntaxException failure) {
                throw new RenderFailure("unknown_target", typeId + ": the game cannot read the SNBT fragment "
                        + fragment + ": " + failure.getMessage(), failure);
            }
        }
        ProblemReporter.Collector reporter = new ProblemReporter.Collector(entity.problemPath());
        TagValueOutput output = TagValueOutput.createWithContext(reporter, entity.registryAccess());
        entity.saveWithoutId(output);
        CompoundTag merged = output.buildResult();
        for (CompoundTag fragment : parsed) {
            merged.merge(fragment);
        }
        entity.load(TagValueInput.create(reporter, entity.registryAccess(), merged));
        if (hasProblems(reporter)) {
            throw new RenderFailure("unsupported", typeId + ": the game reported problems loading the variant "
                    + fragments + ": " + reporter.getTreeReport());
        }
        TagValueOutput check = TagValueOutput.createWithContext(reporter, entity.registryAccess());
        entity.saveWithoutId(check);
        CompoundTag saved = check.buildResult();
        int variantFragments = baby ? parsed.size() - 1 : parsed.size();
        for (int i = 0; i < variantFragments; i++) {
            if (!NbtUtils.compareNbt(parsed.get(i), saved, true)) {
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
     * A hanging entity (painting, item frame) is drawn by its renderer from its attachment direction,
     * not from its yaw, and a new one faces south: it is turned to face north, as the other entities
     * do with yaw 180, by the direction it saves ({@code facing} of a painting, {@code Facing} of an
     * item frame) through the same save and load as the variant data.
     */
    private static void faceViewer(Entity entity, String typeId) throws RenderFailure {
        if (!(entity instanceof HangingEntity hanging) || hanging.getDirection() == Direction.NORTH) {
            return;
        }
        ProblemReporter.Collector reporter = new ProblemReporter.Collector(entity.problemPath());
        TagValueOutput output = TagValueOutput.createWithContext(reporter, entity.registryAccess());
        entity.saveWithoutId(output);
        CompoundTag saved = output.buildResult();
        if (saved.contains("facing")) {
            saved.putByte("facing", (byte) Direction.NORTH.get2DDataValue());
        } else if (saved.contains("Facing")) {
            saved.putByte("Facing", (byte) Direction.NORTH.get3DDataValue());
        }
        entity.load(TagValueInput.create(reporter, entity.registryAccess(), saved));
        if (hasProblems(reporter) || hanging.getDirection() != Direction.NORTH) {
            throw new RenderFailure("unsupported", typeId + ": the game did not turn the hanging entity to face the "
                    + "viewer (" + hanging.getDirection() + ")" + (!hasProblems(reporter) ? "" : ": "
                    + reporter.getTreeReport()));
        }
    }

    /**
     * A display entity draws from a render state ({@code Display#renderState} and its block, item or
     * text part) that only its client tick builds, once its data has changed: the game marks it in
     * {@code onSyncedDataUpdated} when the server sends the entity's data. A portrait entity is never
     * sent any, so DisplayRenderer would draw nothing. The mark is set and the game's own tick run
     * once: it builds the state from the entity's data, nothing else (no vehicle, no interpolation step).
     */
    private static void buildDisplayState(Display display, String typeId) throws RenderFailure {
        ((DisplayAccessor) display).mas$setUpdateRenderState(true);
        display.tick();
        if (display.renderState() == null) {
            throw new RenderFailure("unsupported", typeId + ": the game's client tick did not build the display "
                    + "entity's render state");
        }
    }

    /** Whether the collector holds a problem ({@code forEach}: the same in 26.3 and 26.4). */
    private static boolean hasProblems(ProblemReporter.Collector reporter) {
        boolean[] found = {false};
        reporter.forEach((path, problem) -> found[0] = true);
        return found[0];
    }

    /** Facing the viewer as in the inventory screen (body yaw 180), head and body aligned, no pitch. */
    private static void pose(Entity entity) {
        entity.setYRot(180.0F);
        entity.yRotO = 180.0F;
        entity.setXRot(0.0F);
        entity.xRotO = 0.0F;
        if (entity instanceof LivingEntity living) {
            living.setYBodyRot(180.0F);
            living.yBodyRotO = 180.0F;
            living.setYHeadRot(180.0F);
            living.yHeadRotO = 180.0F;
        }
    }

    /** The inventory screen's render state, without anything of the world around the entity. */
    private static void neutral(EntityRenderState state) {
        state.shadowPieces.clear();
        state.shadowRadius = 0.0F;
        state.outlineColor = EntityRenderState.NO_OUTLINE;
        state.lightCoords = GameFacts.FULL_BRIGHT;
        state.nameTag = null;
        state.nameTagAttachment = null;
        state.scoreText = null;
        state.leashStates = null;
        state.displayFireAnimation = false;
        if (state instanceof GuardianRenderState guardian) {
            // A guardian's tail starts its sway at a random phase (Guardian's constructor): phase 0.
            guardian.tailAnimation = 0.0F;
            // Its eye follows the camera entity, the studio world's player, whose place depends on
            // the version's world: the eye would move from one version to the next (D-163). It looks
            // at a viewer straight ahead at its own height, as GuardianModel draws it for a player
            // in front of the guardian: eye centred, low position.
            if (guardian.eyePosition != null && guardian.lookDirection != null) {
                guardian.lookAtPosition = new Vec3(guardian.eyePosition.x + guardian.lookDirection.x,
                        guardian.eyePosition.y, guardian.eyePosition.z + guardian.lookDirection.z);
            } else {
                guardian.lookAtPosition = null;
            }
        } else if (state instanceof ArmorStandRenderState stand) {
            stand.wiggle = ARMOR_STAND_AT_REST;
        }
        if (state instanceof LivingEntityRenderState living) {
            living.bodyRot = 180.0F;
            living.yRot = 0.0F;
            living.xRot = 0.0F;
            living.boundingBoxWidth = living.boundingBoxWidth / living.scale;
            living.boundingBoxHeight = living.boundingBoxHeight / living.scale;
            living.scale = 1.0F;
        }
    }

    @Override
    public Placement initialPlacement() {
        return initial;
    }

    @Override
    public Lighting.Entry lighting() {
        return Lighting.Entry.ENTITY_IN_UI;
    }

    /**
     * Always: an entity drawing an enchanted item (thrown bottle o' enchanting, enchanted trident)
     * keeps the glint the game draws, at instant 0, so that the black and white passes and every run
     * show the same pixels (a moving glint failed the pass comparison).
     */
    @Override
    public boolean glintFrozen() {
        return true;
    }

    @Override
    public void submit(PoseStack pose, SubmitNodeStorage storage, int canvas, Placement placement) {
        float scale = placement.unit * canvas;
        pose.pushPose();
        pose.translate(canvas / 2.0F + placement.offsetX * canvas, canvas / 2.0F + placement.offsetY * canvas, 0.0F);
        // As the game's picture-in-picture GUI renderers: z is flipped for the GUI depth.
        pose.scale(scale, scale, -scale);
        GameCalls.rotate(pose, rotation);
        pose.translate(-center.x, -center.y, -center.z);
        dispatcher.submit(state, camera, 0.0, 0.0, 0.0, pose, storage);
        pose.popPose();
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
