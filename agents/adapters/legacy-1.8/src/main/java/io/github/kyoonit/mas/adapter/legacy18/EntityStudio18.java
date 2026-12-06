package io.github.kyoonit.mas.adapter.legacy18;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import io.github.kyoonit.mas.adapter.legacy18.mixin.GuardianEntityAccessor;
import io.github.kyoonit.mas.adapter.legacy18.mixin.WitherEntityAccessor;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.studio.Camera;
import net.minecraft.block.spawner.MobSpawner;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.BossBar;
import net.minecraft.client.render.entity.EntityRenderDispatcher;
import net.minecraft.client.render.platform.GLX;
import net.minecraft.client.render.platform.GlStateManager;
import net.minecraft.client.render.platform.Lighting;
import net.minecraft.entity.Entities;
import net.minecraft.entity.EnderCrystalEntity;
import net.minecraft.entity.Entity;
import net.minecraft.entity.ItemEntity;
import net.minecraft.entity.PrimedTntEntity;
import net.minecraft.entity.FallingBlockEntity;
import net.minecraft.entity.decoration.DecorationEntity;
import net.minecraft.entity.decoration.LeadKnotEntity;
import net.minecraft.entity.global.LightningBoltEntity;
import net.minecraft.entity.projectile.EnderPearlEntity;
import net.minecraft.entity.living.ArmorStandEntity;
import net.minecraft.entity.living.LivingEntity;
import net.minecraft.entity.living.mob.monster.GuardianEntity;
import net.minecraft.entity.living.mob.monster.boss.EnderDragonEntity;
import net.minecraft.entity.living.mob.monster.boss.WitherEntity;
import net.minecraft.entity.vehicle.SpawnerMinecartEntity;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.SnbtParser;
import net.minecraft.util.math.Box;
import net.minecraft.world.World;
import org.lwjgl.opengl.GL11;

/**
 * Entity portraits of Minecraft 1.8 (wave 04, section 6.3): the entity is made by the game from its
 * registered type, given its variant's data through the game's own NBT reading, posed, and drawn by
 * the game's entity renderer along the path of the inventory screen's player
 * ({@code SurvivalInventoryScreen.renderEntity}).
 *
 * <ul>
 * <li>Creation: {@code Entities.createSilently(key, world)} in the studio world, not added to it
 * (nothing is simulated, nothing stays), with a fixed network id. The lightning bolt, which the
 * entity list does not hold, is made by its constructor as {@code /summon} does; the thrown ender
 * pearl, which has no world-only constructor, by the constructor the game uses when a pearl is
 * thrown, the studio's player as its thrower.</li>
 * <li>Data: {@code writeNbtWithoutId}, then each fragment of {@code data.nbt} parsed by
 * {@code SnbtParser} and deep-merged in order, then {@code readNbt}. A hanging entity (painting,
 * item frame, leash knot) has no facing before it is placed, so it starts from the compound
 * {@code /summon} gives it: {@code {Facing:0b, TileX, TileY, TileZ}} (facing south). A falling block
 * stands at a fixed spot, not above the player ({@link #FALLING_BLOCK_X}).</li>
 * <li>Standard pose: yaw = {@code -camera.yaw} (body, head, and their previous values; the armor stand's
 * own yaw is {@link #ARMOR_STAND_PLATE_YAW}), pitch 0, no
 * walk, no hurt or death animation, no fire, no name. Values the game draws at random and its
 * renderers read are fixed: the ender crystal's spin, the guardian's tail, the lightning's seed;
 * the ender dragon's body history (it turns by that, not by its body yaw) and the wither's side
 * heads follow the body, and the head of a spawner minecart's mob is along its body. Primed TNT,
 * made with a fuse of 0 (drawn swollen and all white), gets a fuse of 79: a block lit one tick ago
 * (lit = 80), drawn plain, outside its 5-tick white flashes. The armor stand of 1.8 has no hit wobble
 * to fix: its renderer ({@code ArmorStandRenderer.applyRotation}) turns it by its body yaw only (the
 * wobble came with 1.9).</li>
 * <li>Drawing: the inventory screen's state (alpha test above 0.1, no blending, normals rescaled:
 * D-197, kept on through the game's render call) and transform
 * ({@code scale(-s, s, s)}, 180° around z, the entity
 * lighting set at 135° around y), then {@code camera.pitch} around x (seen from above when
 * positive), the camera of the billboards set to 180° / {@code camera.pitch} so that sprites face
 * the viewer, no shadow, no hitbox, then {@code EntityRenderDispatcher.render(entity, 0, 0, 0, yaw,
 * 1)}. The scene origin is the centre of the entity's box. The few renderers that ignore the yaw
 * (primed TNT, falling block, ender crystal, leash knot, lightning) are turned by the camera's yaw
 * around the vertical before the call, in the same sense.</li>
 * </ul>
 */
final class EntityStudio18 {
    /** Height of the studio spot: above any flat world's ground, fully sky-lit. */
    private static final double STUDIO_Y = 200.0;
    /**
     * Where a falling block is drawn, the same in every world (D-115, D-167, wave U5), as the agents of
     * 1.0 to 1.7 and 1.9 to 1.14: the centre of block (0, 200, 0). {@code FallingBlockRenderer} offsets
     * the model's vertices by minus the entity's block position and draws them there, in floats: at the
     * player's block (a spawn the world draws at random, some 500 blocks out) the rounding can move the
     * cube's edges by a fraction of a pixel from one world to another. The renderer draws without
     * lighting; an unloaded chunk answers air at that block, so the block is drawn.
     */
    private static final double FALLING_BLOCK_X = 0.5;
    private static final double FALLING_BLOCK_Z = 0.5;
    /** The thrown ender pearl, made like a thrown one: with a thrower. */
    private static final String PEARL = "ThrownEnderpearl";
    /** Fraction of the trial canvas the entity's bounding sphere takes. */
    private static final double TRIAL_FILL = 0.75;
    /** Box of the lightning bolt, which its entity does not have: 128 blocks up, about ±40 across. */
    private static final double LIGHTNING_WIDTH = 80.0;
    private static final double LIGHTNING_HEIGHT = 128.0;
    /**
     * Network id of every portrait entity, and of the mob a spawner minecart shows, the same for every
     * job. The game numbers entities from a global counter ({@code Entity.nextNetworkId}) and
     * {@code MinecartRenderer.render} shifts a minecart by up to 0.002 block from a hash of
     * {@code getNetworkId()}: without it, a minecart's portrait would depend on how many entities were
     * made before it (the session's jobs, its filter, a relaunch). Negative, never a world entity's;
     * no portrait entity is added to the world, so nothing looks it up by id. The 26.3 adapter's value.
     */
    private static final int SCENE_ID = -64;

    private EntityStudio18() {
    }

    static LegacyRenderBackend.Scene prepare(RenderTarget target) throws RenderFailure {
        String type = target.id;
        JsonElement declared = target.data.get("type");
        if (declared != null && declared.isJsonPrimitive() && declared.getAsJsonPrimitive().isString()) {
            type = declared.getAsString();
        }
        String key = Entities18.key(type);
        if (key == null) {
            throw new RenderFailure("unknown_target", "no entity type " + type + " in this version");
        }
        if ("Item".equals(key)) {
            throw new RenderFailure("unsupported", type + ": an item entity made by its type holds no item "
                    + "(1.8 would draw its missing model)");
        }
        Minecraft mc = Minecraft.getInstance();
        World world = mc.world;
        if (world == null || mc.player == null) {
            throw new RenderFailure("game_error", "the studio world is not open");
        }
        double x = Math.floor(mc.player.x) + 0.5;
        double z = Math.floor(mc.player.z) + 0.5;
        Entity entity;
        if (Entities18.LIGHTNING.equals(key)) {
            entity = new LightningBoltEntity(world, x, STUDIO_Y, z);
        } else if (PEARL.equals(key)) {
            // EnderPearlEntity has no world-only constructor (createSilently and /summon fail): the
            // game makes a pearl only when one is thrown, with its thrower; the studio's player is it.
            entity = new EnderPearlEntity(world, mc.player);
        } else {
            entity = Entities.createSilently(key, world);
        }
        if (entity == null) {
            // Entities.createSilently needs a (World) constructor; /summon fails the same way.
            throw new RenderFailure("unsupported", "1.8 cannot create a " + key + " from its type alone (no "
                    + "world-only constructor; /summon fails the same way)");
        }
        if (entity instanceof FallingBlockEntity) {
            x = FALLING_BLOCK_X;
            z = FALLING_BLOCK_Z;
        }
        try {
            entity.setNetworkId(SCENE_ID);
            entity.setPositionAndAngles(x, STUDIO_Y, z, 0.0F, 0.0F);
            applyData(entity, target, x, z);
            pose(entity, target.camera);
        } catch (RenderFailure failure) {
            entity.remove();
            throw failure;
        } catch (RuntimeException failure) {
            entity.remove();
            throw new RenderFailure("game_error", "the game could not prepare " + target.id
                    + (target.variant == null ? "" : " " + target.variant) + ": " + failure, failure);
        }
        return new EntityScene(entity, target.camera, target.glint);
    }

    private static void applyData(Entity entity, RenderTarget target, double x, double z) throws RenderFailure {
        JsonElement list = target.data.get("nbt");
        NbtCompound nbt = new NbtCompound();
        if (entity instanceof DecorationEntity && ((DecorationEntity) entity).dir == null) {
            nbt.putByte("Facing", (byte) 0);
            nbt.putInt("TileX", (int) Math.floor(x));
            nbt.putInt("TileY", (int) STUDIO_Y);
            nbt.putInt("TileZ", (int) Math.floor(z));
        } else if (entity instanceof LightningBoltEntity) {
            // The bolt has no saved data (its write and read are empty): only the seed matters.
            if (list != null && list.isJsonArray() && list.getAsJsonArray().size() > 0) {
                throw new RenderFailure("unknown_target", target.id + ": the lightning bolt takes no data");
            }
            return;
        } else {
            entity.writeNbtWithoutId(nbt);
        }
        if (list != null && !list.isJsonNull()) {
            if (!list.isJsonArray()) {
                throw new RenderFailure("unknown_target", target.id + ": data.nbt is not an array");
            }
            JsonArray fragments = list.getAsJsonArray();
            for (JsonElement fragment : fragments) {
                if (!fragment.isJsonPrimitive() || !fragment.getAsJsonPrimitive().isString()) {
                    throw new RenderFailure("unknown_target", target.id + ": an nbt fragment is not a string");
                }
                NbtCompound parsed;
                try {
                    parsed = SnbtParser.parse(fragment.getAsString());
                } catch (Exception e) {
                    throw new RenderFailure("unknown_target", target.id + ": the nbt fragment "
                            + fragment.getAsString() + " is not valid NBT: " + e.getMessage());
                }
                nbt.merge(parsed);
            }
        }
        entity.readNbt(nbt);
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
            entity.setCustomName("");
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
            ((EnderCrystalEntity) entity).renderTicks = 0;
        } else if (entity instanceof GuardianEntity) {
            GuardianEntityAccessor guardian = (GuardianEntityAccessor) entity;
            guardian.mas$setTailAngle(0.0F);
            guardian.mas$setPrevTailAngle(0.0F);
        } else if (entity instanceof LightningBoltEntity) {
            ((LightningBoltEntity) entity).seed = 0L;
        } else if (entity instanceof PrimedTntEntity) {
            // Made by its type, primed TNT has a fuse of 0: drawn swollen and all white. The renderer
            // flashes it white while fuse / 5 is even; 79 is a block lit one tick ago (lit = 80), plain.
            ((PrimedTntEntity) entity).fuseTimer = 79;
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
        } else if (entity instanceof SpawnerMinecartEntity) {
            // The caged mob is made by the spawner when first drawn (MobSpawner.getDisplayEntity), and
            // the LivingEntity constructor turns its head by a random yaw (Math.random() * 2 pi, read
            // as degrees: 0 to 6.3) that MobSpawnerRenderer.renderDisplayEntity never resets (it sets
            // yaw and pitch only). Made here by the same call, its head along its body (yaw 0).
            MobSpawner spawner = ((SpawnerMinecartEntity) entity).getSpawner();
            Entity shown = spawner.getDisplayEntity(spawner.getWorld());
            if (shown != null) {
                shown.setNetworkId(SCENE_ID);
                if (shown instanceof LivingEntity) {
                    LivingEntity mob = (LivingEntity) shown;
                    mob.headYaw = 0.0F;
                    mob.lastHeadYaw = 0.0F;
                    mob.bodyYaw = 0.0F;
                    mob.lastBodyYaw = 0.0F;
                }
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
         * primed TNT, the falling block, the ender crystal, the leash knot, the lightning bolt.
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
            float bossHealth = BossBar.health;
            int bossTimer = BossBar.timer;
            String bossName = BossBar.name;
            boolean bossSky = BossBar.modifiesSkyColor;
            boolean rendered;
            // The state the inventory screen draws its entity in: GameRenderer.render sets
            // alphaFunc(GREATER, 0.1) before the screen, whose background (GuiElement.fillGradient)
            // leaves the alpha test on and blending off. The game's frame ends with RenderTarget.draw,
            // which turns the alpha test off: a pass drawn first in a frame kept it off, and a renderer
            // that does not turn it on itself (EnderCrystalRenderer) drew its transparent texels, which
            // hid the crystal's cube behind its glass, depending on when the pass was drawn.
            GlStateManager.enableAlphaTest();
            GlStateManager.alphaFunc(GL11.GL_GREATER, 0.1F);
            GlStateManager.disableBlend();
            GlStateManager.blendFuncSeparate(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA, GL11.GL_ONE,
                    GL11.GL_ZERO);
            GlStateManager.enableColorMaterial();
            // The canvas scale shrinks the normals: the living, arrow and item renderers turn normal
            // rescaling on themselves, primed TNT, minecarts, boats, the ender crystal, the item frame
            // and the experience orb do not, and were lit darker than the game lights them (D-197, as
            // the agents of 1.0 to 1.7). On for every pass, and kept on through the game's render call
            // (Hooks.keepRescaleNormal): the chest renderer turned it off before the chest minecart's cart,
            // the living renderer before the spawner minecart's cart.
            GlStateManager.enableRescaleNormal();
            GlStateManager.pushMatrix();
            try {
                // SurvivalInventoryScreen.renderEntity, with the canvas scale and the camera's angles.
                GlStateManager.translatef(size / 2.0F + placement.offsetX * size,
                        size / 2.0F + placement.offsetY * size, 0.0F);
                GlStateManager.scalef(-s, s, s);
                GlStateManager.rotatef(180.0F, 0.0F, 0.0F, 1.0F);
                GlStateManager.rotatef(135.0F, 0.0F, 1.0F, 0.0F);
                Lighting.turnOn();
                GlStateManager.rotatef(-135.0F, 0.0F, 1.0F, 0.0F);
                GlStateManager.rotatef(camera.pitchDegrees, 1.0F, 0.0F, 0.0F);
                GlStateManager.translatef(0.0F, (float) -centreY, 0.0F);
                if (worldAligned) {
                    // The renderer ignores the yaw: turn the entity by the camera's yaw here, in the
                    // sense a mob turns when its yaw is -camera.yaw.
                    GlStateManager.rotatef(camera.yawDegrees, 0.0F, 1.0F, 0.0F);
                }
                dispatcher.cameraYaw = 180.0F;
                dispatcher.cameraPitch = camera.pitchDegrees;
                dispatcher.setRenderShadow(false);
                dispatcher.setRenderHitboxes(false);
                Hooks.beginPortrait();
                rendered = dispatcher.render(drawn, 0.0, 0.0, 0.0, drawn.yaw, 1.0F);
            } catch (RuntimeException failure) {
                throw new RenderFailure("game_error", "the game failed while drawing " + Entities18.id(
                        String.valueOf(Entities.getKey(drawn))) + ": " + failure, failure);
            } finally {
                Hooks.endPortrait();
                dispatcher.cameraYaw = savedYaw;
                dispatcher.cameraPitch = savedPitch;
                dispatcher.setRenderShadow(savedShadow);
                dispatcher.setRenderHitboxes(savedHitboxes);
                BossBar.health = bossHealth;
                BossBar.timer = bossTimer;
                BossBar.name = bossName;
                BossBar.modifiesSkyColor = bossSky;
                GlStateManager.popMatrix();
                Lighting.turnOff();
                GlStateManager.disableRescaleNormal();
                GlStateManager.activeTexture(GLX.GL_TEXTURE1);
                GlStateManager.disableTexture();
                GlStateManager.activeTexture(GLX.GL_TEXTURE0);
            }
            if (!rendered) {
                throw new RenderFailure("unsupported", "the game has no renderer for this entity");
            }
        }
    }
}
