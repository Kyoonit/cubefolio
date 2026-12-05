package io.github.kyoonit.mas.adapter.legacy114;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import io.github.kyoonit.mas.adapter.legacy114.mixin.DecorationEntityAccessor;
import io.github.kyoonit.mas.adapter.legacy114.mixin.GuardianEntityAccessor;
import io.github.kyoonit.mas.adapter.legacy114.mixin.WitherEntityAccessor;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.studio.Camera;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.entity.EntityRenderDispatcher;
import net.minecraft.entity.EnderCrystalEntity;
import net.minecraft.entity.Entity;
import net.minecraft.entity.EntityType;
import net.minecraft.entity.FallingBlockEntity;
import net.minecraft.entity.PrimedTntEntity;
import net.minecraft.entity.data.SyncedData;
import net.minecraft.entity.decoration.DecorationEntity;
import net.minecraft.entity.decoration.ItemFrameEntity;
import net.minecraft.entity.decoration.LeadKnotEntity;
import net.minecraft.entity.global.LightningBoltEntity;
import net.minecraft.entity.living.ArmorStandEntity;
import net.minecraft.entity.living.LivingEntity;
import net.minecraft.entity.living.mob.monster.GuardianEntity;
import net.minecraft.entity.living.mob.monster.boss.EnderDragonEntity;
import net.minecraft.entity.living.mob.monster.boss.WitherEntity;
import net.minecraft.nbt.NbtByte;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtDouble;
import net.minecraft.nbt.NbtElement;
import net.minecraft.nbt.NbtList;
import net.minecraft.nbt.NbtUtils;
import net.minecraft.nbt.SnbtParser;
import net.minecraft.server.integrated.IntegratedServer;
import net.minecraft.util.math.BlockPos;
import net.minecraft.util.math.Box;
import net.minecraft.util.math.Direction;
import net.minecraft.world.World;
import net.minecraft.world.dimension.DimensionType;
import org.lwjgl.opengl.GL11;

/**
 * Entity portraits of Minecraft 1.13 and 1.14: the entity is made by the game from its registered
 * type, given its variant's data through the game's own NBT reading, posed, and drawn by the game's
 * entity renderer along the path of the inventory screen's player ({@code InventoryScreen}: the same
 * transform in 1.13 and 1.14 as in 1.12.2, whose agent this follows).
 *
 * <ul>
 * <li>Creation: {@code EntityType.create(world)} in the studio world, not added to it (nothing is
 * simulated, nothing stays), with a fixed network id, at the studio spot (0.5, 200, 0.5): a fixed
 * point, never the player's, whose spawn the game draws at random (a falling block, drawn at its
 * block position in floats, would change with it). The light the renderers read there is that of
 * the open sky by day whether the chunk is loaded or not (EntityLightMixin), and the canvas draws
 * with the lightmap unit off. The lightning bolt, which its type cannot
 * create ({@code EntityType.Builder.empty}), is made by its constructor as {@code /summon} does; the
 * fishing bobber, also created by nothing but its fishing rod, is an {@code unsupported} failure.</li>
 * <li>Data: {@code writeNbtWithoutId}, then each fragment of {@code data.nbt} parsed by
 * {@code SnbtParser} and deep-merged in order, then {@code readNbt} (the {@code /data merge entity}
 * path, as {@code fabric-1.15-1.16} does). The entity must save every fragment back (a top-level
 * {@code 0b} flag it does not write counts as saved), and a baby fragment must make a baby; otherwise
 * the variant is an {@code unsupported} failure, never silently dropped. The entities whose data 1.14
 * reads only on its server (villager, fox: {@link GameCalls#readsDataOnServer}) are read by the
 * integrated server into a twin whose synced data the portrait entity takes, as a client does
 * ({@link #readOnServer}). The leash knot is made by the constructor the client uses for the
 * server's spawn packet, the only one that gives it its box. A painting or an item frame
 * made by its type has no attachment and cannot be saved: it is first read from the compound
 * {@code /summon} gives it, at the studio spot, facing south; once its data is read, the game places
 * it again from its facing and motive ({@code updateShape}, DecorationEntityAccessor), which loading
 * no longer does from 1.14.3.</li>
 * <li>Standard pose: yaw = {@code -camera.yaw} (body, head, and their previous values; the armor stand's
 * own yaw is {@link #ARMOR_STAND_PLATE_YAW}), pitch 0, no
 * walk, no hurt or death animation, no fire, no name. Values the game draws at random and its
 * renderers read are fixed: the end crystal's spin, the guardian's tail, the lightning's seed; the
 * ender dragon's body history and the wither's side heads follow the body. Primed TNT gets a fuse of
 * 79, a block lit one tick ago, drawn plain outside its white flashes, as the older agents draw
 * it. An armor stand is drawn at rest, outside the wobble of a recent hit
 * ({@link #ARMOR_STAND_AT_REST}).</li>
 * <li>Drawing: the inventory screen's state (normals rescaled: D-197, kept on through
 * the game's render call) and transform
 * ({@code scale(-s, s, s)}, 180° around z,
 * the entity lighting set at 135° around y), then {@code camera.pitch} around x, the camera of the
 * billboards set to 180° / {@code camera.pitch}, no shadow, no hitbox, then
 * {@code EntityRenderDispatcher.render(entity, 0, 0, 0, yaw, 1, false)}. The scene origin is the
 * centre of the entity's box. The renderers that ignore the yaw (primed TNT, falling block, end
 * crystal, leash knot, lightning) are turned by the camera's yaw before the call. The guardian's eye,
 * which follows the camera entity, looks straight ahead (GuardianEyeMixin, D-163).</li>
 * </ul>
 */
final class EntityStudio114 {
    /** The studio spot: a fixed point above any flat world's ground, whatever the player's position. */
    private static final double STUDIO_X = 0.5;
    private static final double STUDIO_Y = 200.0;
    private static final double STUDIO_Z = 0.5;
    /** Fraction of the trial canvas the entity's bounding sphere takes. */
    private static final double TRIAL_FILL = 0.75;
    /** Box of the lightning bolt, which its entity does not have: 128 blocks up, about ±40 across. */
    private static final double LIGHTNING_WIDTH = 80.0;
    private static final double LIGHTNING_HEIGHT = 128.0;
    /**
     * Network id of every portrait entity, the same for every job: the minecart renderer shifts a
     * minecart by up to 0.002 block from a hash of its id, and the game numbers entities from a
     * global counter. Negative, never a world entity's; no portrait entity is added to the world.
     */
    private static final int SCENE_ID = -64;
    /** Longest wait for the integrated server to read an entity's data ({@link #readOnServer}). */
    private static final long SERVER_READ_SECONDS = 30L;
    /**
     * An armor stand wobbles while the world time minus the time of its last hit, plus the partial
     * tick, is under 5 ({@code ArmorStandRenderer.applyRotation}): its last hit is set 5 ticks before
     * the world time of each drawing, so that it is at rest whatever the studio world's age (D-115, as
     * the Fabric agents).
     */
    private static final long ARMOR_STAND_AT_REST = 5L;

    private EntityStudio114() {
    }

    static LegacyRenderBackend.Scene prepare(RenderTarget target) throws RenderFailure {
        String typeId = target.id;
        JsonElement declared = target.data.get("type");
        if (declared != null && declared.isJsonPrimitive() && declared.getAsJsonPrimitive().isString()) {
            typeId = declared.getAsString();
        }
        EntityType<?> type = Entities114.type(typeId);
        if (type == null) {
            throw new RenderFailure("unknown_target", "no entity type " + typeId + " in this version");
        }
        if (Entities114.PLAYER.equals(typeId)) {
            throw new RenderFailure("unsupported", "the player is not created from the entity registry "
                    + "(it needs a connection and a profile)");
        }
        Minecraft mc = Minecraft.getInstance();
        World world = mc.world;
        if (world == null || mc.player == null) {
            throw new RenderFailure("game_error", "the studio world is not open");
        }
        double x = STUDIO_X;
        double z = STUDIO_Z;
        Entity entity;
        if (Entities114.LIGHTNING.equals(typeId)) {
            entity = new LightningBoltEntity(world, x, STUDIO_Y, z, false);
        } else if (type == EntityType.LEASH_KNOT) {
            // As the client makes a knot from the server's spawn packet: only this constructor gives
            // it its box (its type's constructor leaves the empty box at the origin, and placing the
            // knot does not move a box).
            entity = new LeadKnotEntity(world, new BlockPos(x, STUDIO_Y, z));
        } else {
            try {
                entity = type.create(world);
            } catch (RuntimeException failure) {
                throw new RenderFailure("unsupported", "the game cannot create " + typeId + " on the client: "
                        + failure, failure);
            }
        }
        if (entity == null) {
            // EntityType.Builder.empty: the fishing bobber, made only by a fishing rod and its player.
            throw new RenderFailure("unsupported", "the game refused to create " + typeId + " from its type");
        }
        boolean done = false;
        try {
            entity.setNetworkId(SCENE_ID);
            entity.setPositionAndAngles(x, STUDIO_Y, z, 0.0F, 0.0F);
            applyData(entity, typeId, target, x, z);
            if (entity instanceof DecorationEntity && !(entity instanceof LeadKnotEntity)) {
                // Placed again from its loaded facing and motive: from 1.14.3 loading no longer places a
                // decoration, and the box the portrait is framed by would be the previous motive's.
                ((DecorationEntityAccessor) entity).mas$updateShape();
            }
            pose(entity, target.camera);
            EntityScene scene = new EntityScene(entity, target.camera, target.glint);
            done = true;
            return scene;
        } catch (RenderFailure failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw new RenderFailure("game_error", "the game could not prepare " + target.id
                    + (target.variant == null ? "" : " " + target.variant) + ": " + failure, failure);
        } finally {
            if (!done) {
                entity.remove();
            }
        }
    }

    private static void applyData(Entity entity, String typeId, RenderTarget target, double x, double z)
            throws RenderFailure {
        List<String> fragments = fragments(target);
        boolean baby = target.data.has("baby") && target.data.get("baby").getAsBoolean();
        if (entity instanceof LightningBoltEntity) {
            // The bolt has no saved data (its write and read are empty): only the seed matters.
            if (!fragments.isEmpty()) {
                throw new RenderFailure("unknown_target", typeId + ": the lightning bolt takes no data");
            }
            return;
        }
        if (entity instanceof DecorationEntity && !(entity instanceof LeadKnotEntity)) {
            // Made by its type, a painting or an item frame hangs nowhere (no attachment block), and the
            // game cannot save it: read it first from what /summon gives it, at the studio spot, facing
            // south (towards the viewer of the inventory transform). A painting saves its facing as a
            // horizontal index, an item frame (which may face up or down since 1.13) as a direction index.
            NbtCompound seed = new NbtCompound();
            NbtList pos = new NbtList();
            pos.add(new NbtDouble(x));
            pos.add(new NbtDouble(STUDIO_Y));
            pos.add(new NbtDouble(z));
            seed.put("Pos", pos);
            seed.putByte("Facing", (byte) (entity instanceof ItemFrameEntity ? Direction.SOUTH.getId()
                    : Direction.SOUTH.getIdHorizontal()));
            seed.putInt("TileX", (int) Math.floor(x));
            seed.putInt("TileY", (int) STUDIO_Y);
            seed.putInt("TileZ", (int) Math.floor(z));
            entity.readNbt(seed);
        }
        if (fragments.isEmpty()) {
            return;
        }
        List<NbtCompound> parsed = new ArrayList<NbtCompound>();
        for (String fragment : fragments) {
            try {
                parsed.add(SnbtParser.parse(fragment));
            } catch (Exception failure) {
                throw new RenderFailure("unknown_target", typeId + ": the game cannot read the SNBT fragment "
                        + fragment + ": " + failure.getMessage(), failure);
            }
        }
        NbtCompound merged = entity.writeNbtWithoutId(new NbtCompound());
        for (NbtCompound fragment : parsed) {
            merged.merge(fragment);
        }
        NbtCompound saved;
        if (GameCalls.readsDataOnServer(entity)) {
            saved = readOnServer(entity, merged, typeId, fragments);
        } else {
            try {
                entity.readNbt(merged);
            } catch (RuntimeException failure) {
                throw new RenderFailure("unsupported", typeId + ": the game failed to load the variant " + fragments
                        + ": " + failure, failure);
            }
            saved = entity.writeNbtWithoutId(new NbtCompound());
        }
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
     * The game's path for an entity whose saved data only its server can read
     * ({@link GameCalls#readsDataOnServer}): the integrated server reads the merged data into a twin of
     * the entity (made by the same type in the studio world's overworld, never added to it), and the
     * portrait entity takes the twin's synced data as a client takes it from the server's entity data
     * packet ({@code SyncedData.update}). Returns what the twin saves, for the saved-back check.
     */
    @SuppressWarnings("unchecked")
    private static NbtCompound readOnServer(Entity entity, final NbtCompound merged, final String typeId,
            List<String> fragments) throws RenderFailure {
        final IntegratedServer server = Minecraft.getInstance().getServer();
        if (server == null) {
            throw new RenderFailure("game_error", "the studio world has no integrated server");
        }
        final EntityType<?> type = entity.getType();
        final Object[] outcome = new Object[3];
        final CountDownLatch done = new CountDownLatch(1);
        GameCalls.onServerThread(server, new Runnable() {
            @Override
            public void run() {
                Entity twin = null;
                try {
                    twin = type.create(server.getWorld(DimensionType.OVERWORLD));
                    if (twin == null) {
                        throw new IllegalStateException("the server refused to create " + typeId);
                    }
                    twin.readNbt(merged);
                    outcome[0] = twin.writeNbtWithoutId(new NbtCompound());
                    outcome[1] = twin.getSyncedData().getAll();
                } catch (Throwable failure) {
                    outcome[2] = failure;
                } finally {
                    if (twin != null) {
                        twin.remove();
                    }
                    done.countDown();
                }
            }
        });
        try {
            if (!done.await(SERVER_READ_SECONDS, TimeUnit.SECONDS)) {
                throw new RenderFailure("game_error", typeId + ": the server did not read the variant data within "
                        + SERVER_READ_SECONDS + " s");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new RenderFailure("game_error", typeId + ": interrupted while the server read the variant data");
        }
        if (outcome[2] != null) {
            Throwable failure = (Throwable) outcome[2];
            throw new RenderFailure("unsupported", typeId + ": the game failed to load the variant " + fragments
                    + " on the server: " + failure, failure);
        }
        if (outcome[1] != null) {
            entity.getSyncedData().update((List<SyncedData.Entry<?>>) outcome[1]);
        }
        return (NbtCompound) outcome[0];
    }

    private static List<String> fragments(RenderTarget target) throws RenderFailure {
        List<String> fragments = new ArrayList<String>();
        JsonElement list = target.data.get("nbt");
        if (list == null || list.isJsonNull()) {
            return fragments;
        }
        if (!list.isJsonArray()) {
            throw new RenderFailure("unknown_target", target.id + ": data.nbt is not an array");
        }
        for (JsonElement fragment : (JsonArray) list) {
            if (!fragment.isJsonPrimitive() || !fragment.getAsJsonPrimitive().isString()) {
                throw new RenderFailure("unknown_target", target.id + ": an nbt fragment is not a string");
            }
            fragments.add(fragment.getAsString());
        }
        return fragments;
    }

    /**
     * Whether {@code saved} holds {@code fragment}: the game's own comparison (a list in the fragment
     * being a part of the saved one), after leaving out the top-level {@code 0b} flags the entity does
     * not write at all (a creeper writes {@code powered} only when it is set).
     */
    private static boolean savedBack(NbtCompound fragment, NbtCompound saved) {
        NbtCompound expected = fragment.copy();
        for (String key : new ArrayList<String>(expected.getKeys())) {
            NbtElement value = expected.get(key);
            if (!saved.contains(key) && value instanceof NbtByte && ((NbtByte) value).getByte() == 0) {
                expected.remove(key);
            }
        }
        return NbtUtils.matches(expected, saved, true);
    }

    /**
     * The armor stand's own yaw. {@code ArmorStandModel} turns the base plate by {@code -entity.yaw}, the
     * only reader of that field in its drawing (the renderer turns the model by the body yaw, the model
     * poses head, body, arms and legs by the stand's own rotations, and the yaw argument of the render
     * call only feeds the shadow): with the camera's yaw there, the plate turned against the body, and
     * the image differed from the Fabric agents', which keep the yaw at 180 and turn the view by the
     * matrix. At 180 the plate is square to the body, as there; body and head keep the camera's yaw.
     */
    private static final float ARMOR_STAND_PLATE_YAW = 180.0F;

    /** The standard pose of a portrait, facing as {@code camera} says. */
    private static void pose(Entity entity, Camera camera) {
        float yaw = -camera.yawDegrees;
        entity.yaw = yaw;
        entity.lastYaw = yaw;
        entity.pitch = 0.0F;
        entity.lastPitch = 0.0F;
        entity.prevX = entity.x;
        entity.prevY = entity.y;
        entity.prevZ = entity.z;
        entity.lastX = entity.x;
        entity.lastY = entity.y;
        entity.lastZ = entity.z;
        entity.extinguish();
        if (!(entity instanceof LightningBoltEntity)) {
            entity.setCustomName(null);
            entity.setCustomNameVisible(false);
        }
        if (entity instanceof LivingEntity) {
            LivingEntity living = (LivingEntity) entity;
            living.bodyYaw = yaw;
            living.lastBodyYaw = yaw;
            living.headYaw = yaw;
            living.lastHeadYaw = yaw;
            living.walkAnimationSpeed = 0.0F;
            living.lastWalkAnimationSpeed = 0.0F;
            living.walkAnimationProgress = 0.0F;
            living.attackAnimationProgress = 0.0F;
            living.lastAttackAnimationProgress = 0.0F;
            living.damagedTimer = 0;
            living.deathTicks = 0;
        }
        if (entity instanceof ArmorStandEntity) {
            entity.yaw = ARMOR_STAND_PLATE_YAW;
            entity.lastYaw = ARMOR_STAND_PLATE_YAW;
        }
        if (entity instanceof EnderCrystalEntity) {
            // Its spin and bob start at a random time: instant 0.
            ((EnderCrystalEntity) entity).renderTicks = 0;
        } else if (entity instanceof GuardianEntity) {
            // A guardian's tail starts its sway at a random phase (its constructor): phase 0.
            GuardianEntityAccessor guardian = (GuardianEntityAccessor) entity;
            guardian.mas$setTailAngle(0.0F);
            guardian.mas$setPrevTailAngle(0.0F);
        } else if (entity instanceof LightningBoltEntity) {
            ((LightningBoltEntity) entity).seed = 0L;
        } else if (entity instanceof PrimedTntEntity) {
            // Made by its type, primed TNT has a fuse of 80, lit this tick. The renderer flashes it
            // white while fuse / 5 is even; 79 is a block lit one tick ago, drawn plain.
            ((PrimedTntEntity) entity).setFuseTimer(79);
        } else if (entity instanceof EnderDragonEntity) {
            // The dragon's renderer turns it by the yaw of its body history (-history yaw), which its
            // tick fills with its own yaw; its model faces the other way from a mob's (180 - bodyYaw).
            EnderDragonEntity dragon = (EnderDragonEntity) entity;
            for (double[] segment : dragon.circularSegmentBuffer) {
                segment[0] = yaw + 180.0F;
                segment[1] = entity.y;
                segment[2] = 0.0;
            }
            dragon.latestSegment = 0;
            dragon.wingPosition = 0.0F;
            dragon.lastWingPosition = 0.0F;
        } else if (entity instanceof WitherEntity) {
            float[] heads = ((WitherEntityAccessor) entity).mas$sideHeadYaws();
            for (int i = 0; i < heads.length; i++) {
                heads[i] = yaw;
            }
        }
    }

    /** A posed entity, kept until {@link #release}. */
    static final class EntityScene extends LegacyRenderBackend.Scene {
        private Entity entity;
        private final Camera camera;
        /** Centre of the drawn extent above the entity's position, and the diagonal of that extent, in blocks. */
        private final double centreY;
        private final double diagonal;
        /**
         * Whether the entity's renderer draws it aligned with the world axes whatever its yaw:
         * primed TNT, the falling block, the end crystal, the leash knot, the lightning bolt.
         */
        private final boolean worldAligned;

        EntityScene(Entity entity, Camera camera, String glint) {
            super(glint);
            this.entity = entity;
            this.camera = camera;
            worldAligned = entity instanceof PrimedTntEntity || entity instanceof FallingBlockEntity
                    || entity instanceof EnderCrystalEntity || entity instanceof LeadKnotEntity
                    || entity instanceof LightningBoltEntity;
            if (entity instanceof LightningBoltEntity) {
                centreY = LIGHTNING_HEIGHT / 2.0;
                diagonal = Math.sqrt(2.0 * LIGHTNING_WIDTH * LIGHTNING_WIDTH + LIGHTNING_HEIGHT * LIGHTNING_HEIGHT);
            } else {
                Box box = entity.getShape();
                centreY = (box.minY + box.maxY) / 2.0 - entity.y;
                double w = box.maxX - box.minX;
                double h = box.maxY - box.minY;
                double d = box.maxZ - box.minZ;
                diagonal = Math.max(0.25, Math.sqrt(w * w + h * h + d * d));
            }
        }

        @Override
        public Placement initialPlacement() {
            return new Placement((float) (TRIAL_FILL / diagonal), 0.0F, 0.0F);
        }

        @Override
        double depth(Placement placement, int size) {
            return placement.unit * size * (diagonal + 2.0) * 2.0;
        }

        @Override
        OffscreenCanvas.Scene bind(final Placement placement) {
            return new OffscreenCanvas.Scene() {
                @Override
                public void draw(int size) throws RenderFailure {
                    drawEntity(placement, size);
                }
            };
        }

        void release() {
            Entity held = entity;
            entity = null;
            if (held != null) {
                held.remove();
            }
        }

        private void drawEntity(Placement placement, int size) throws RenderFailure {
            Entity drawn = entity;
            if (drawn == null) {
                throw new RenderFailure("game_error", "the entity was already released");
            }
            Minecraft mc = Minecraft.getInstance();
            EntityRenderDispatcher dispatcher = mc.getEntityRenderDispatcher();
            float s = placement.unit * size;
            float savedYaw = dispatcher.cameraYaw;
            float savedPitch = dispatcher.cameraPitch;
            boolean savedShadow = dispatcher.shouldRenderShadow();
            boolean savedHitboxes = dispatcher.shouldRenderHitboxes();
            if (dispatcher.getRenderer(drawn) == null) {
                throw new RenderFailure("unsupported", "the game has no renderer for this entity");
            }
            // The state the inventory screen draws its entity in: the alpha test on above 0.1 and no
            // blending (the screen's background leaves them so). The game's frame ends with the alpha
            // test off: without this, a renderer that does not turn it on itself (the end crystal's)
            // would draw its transparent texels, depending on when the pass was drawn (1.12.2 agent).
            Gl.enableAlphaTest();
            Gl.alphaFunc(GL11.GL_GREATER, 0.1F);
            Gl.disableBlend();
            Gl.blendFuncSeparate(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA, GL11.GL_ONE, GL11.GL_ZERO);
            Gl.enableColorMaterial();
            // The canvas scale shrinks the normals: the living, arrow and item renderers turn normal
            // rescaling on themselves, primed TNT, minecarts, boats, the end crystal, the item frame and
            // the experience orb do not, and were lit darker than the game lights them (D-197, as the
            // agents of 1.0 to 1.7; from 1.15 the pose stack leaves normals alone under a uniform
            // positive scale). On for every pass, and kept on through the game's render call
            // (Hooks.keepRescaleNormal): the chest renderer turned it off before the chest minecart's cart.
            Gl.enableRescaleNormal();
            Gl.pushMatrix();
            try {
                // InventoryScreen's entity, with the canvas scale and the camera's angles.
                Gl.translate(size / 2.0F + placement.offsetX * size, size / 2.0F + placement.offsetY * size, 0.0F);
                Gl.scale(-s, s, s);
                Gl.rotate(180.0F, 0.0F, 0.0F, 1.0F);
                Gl.rotate(135.0F, 0.0F, 1.0F, 0.0F);
                Gl.lightingOn();
                Gl.rotate(-135.0F, 0.0F, 1.0F, 0.0F);
                Gl.rotate(camera.pitchDegrees, 1.0F, 0.0F, 0.0F);
                Gl.translate(0.0F, (float) -centreY, 0.0F);
                if (worldAligned) {
                    // The renderer ignores the yaw: turn the entity by the camera's yaw here, in the
                    // sense a mob turns when its yaw is -camera.yaw.
                    Gl.rotate(camera.yawDegrees, 0.0F, 1.0F, 0.0F);
                }
                dispatcher.cameraYaw = 180.0F;
                dispatcher.cameraPitch = camera.pitchDegrees;
                dispatcher.setRenderShadow(false);
                dispatcher.setRenderHitboxes(false);
                if (drawn instanceof ArmorStandEntity) {
                    // At rest (ARMOR_STAND_AT_REST), against the world time the renderer reads in
                    // this drawing.
                    ((ArmorStandEntity) drawn).lastDamageTime = drawn.world.getTime() - ARMOR_STAND_AT_REST;
                }
                // The boss bar is fed by the server's packets, not by the renderer.
                Hooks.beginPortrait();
                dispatcher.render(drawn, 0.0, 0.0, 0.0, drawn.yaw, 1.0F, false);
            } catch (RuntimeException failure) {
                throw new RenderFailure("game_error", "the game failed while drawing "
                        + Entities114.id(drawn.getType()) + ": " + failure, failure);
            } finally {
                Hooks.endPortrait();
                dispatcher.cameraYaw = savedYaw;
                dispatcher.cameraPitch = savedPitch;
                dispatcher.setRenderShadow(savedShadow);
                dispatcher.setRenderHitboxes(savedHitboxes);
                Gl.popMatrix();
                Gl.lightingOff();
                Gl.disableRescaleNormal();
                Gl.activeTexture(Gl.texture1());
                Gl.disableTexture();
                Gl.activeTexture(Gl.texture0());
            }
        }
    }
}
