package io.github.kyoonit.mas.adapter.legacy12;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import io.github.kyoonit.mas.bridge.Placement;
import io.github.kyoonit.mas.bridge.RenderFailure;
import io.github.kyoonit.mas.bridge.RenderTarget;
import io.github.kyoonit.mas.studio.Camera;
import net.minecraft.block.Block;
import net.minecraft.client.Minecraft;
import net.minecraft.client.render.entity.EnderDragonRenderer;
import net.minecraft.client.render.entity.EntityRenderDispatcher;
import net.minecraft.client.render.platform.GLX;
import net.minecraft.client.render.platform.Lighting;
import net.minecraft.entity.EnderCrystalEntity;
import net.minecraft.entity.Entities;
import net.minecraft.entity.Entity;
import net.minecraft.entity.FallingBlockEntity;
import net.minecraft.entity.PrimedTntEntity;
import net.minecraft.entity.decoration.PaintingEntity;
import net.minecraft.entity.global.LightningBoltEntity;
import net.minecraft.entity.mob.MobEntity;
import net.minecraft.entity.mob.monster.boss.EnderDragonEntity;
import net.minecraft.entity.projectile.EnderPearlEntity;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtDouble;
import net.minecraft.nbt.NbtElement;
import net.minecraft.nbt.NbtFloat;
import net.minecraft.nbt.NbtList;
import net.minecraft.util.math.Box;
import net.minecraft.world.World;
import org.lwjgl.opengl.GL11;
import org.lwjgl.opengl.GL12;

/**
 * Entity portraits of Minecraft 1.0 to 1.2.5, ported from the 1.5.2 agent (itself the 1.7.10 and 1.8
 * agents'): the entity is made by its type in the studio world (never added to it), given the
 * variant's saved data, posed, and drawn by the game's entity renderer along the inventory screen's
 * path ({@code SurvivalInventoryScreen.renderEntity}), with the camera's angles and the canvas scale.
 *
 * <p>Differences from 1.5.2: no custom names, no wither, no spawner minecart, no hitbox switch; the
 * painting is not yet a hanging entity (its facing is {@code Dir}); the ender dragon's renderer keeps
 * the dragon it drew last for the boss bar ({@code EnderDragonRenderer.dragon}), which is put back
 * after a portrait. As in 1.5.2 the shadow is drawn only on the blocks just under the entity, and the
 * portrait spot is 200 blocks above the studio's floor, so none is drawn.
 */
final class EntityStudio12 {
    /** Height of the studio spot: above any flat world's ground, fully sky-lit. */
    private static final double STUDIO_Y = 200.0;
    /**
     * Where a falling block or a painting is drawn, the same in every world (D-115, as
     * legacy-1.9-1.12): the centre of block (0, 200, 0). The falling block renderer draws the block at
     * its world position and translates it back, in floats, and a painting places itself from its
     * block and is lit block by block: above the player (a spawn each world draws differently) the
     * rounding moves their edges from one world to another (1.1 in a superflat and in a default
     * world: all 25 paintings differed). They are lit as at the studio spot: an unloaded chunk
     * answers full sky light and no block light, and air around it.
     */
    private static final double FIXED_X = 0.5;
    private static final double FIXED_Z = 0.5;
    /** The thrown ender pearl, made like a thrown one: with a thrower. */
    private static final String PEARL = "ThrownEnderpearl";
    /** Fraction of the trial canvas the entity's bounding sphere takes. */
    private static final double TRIAL_FILL = 0.75;
    /** Box of the lightning bolt, which its entity does not have: 128 blocks up, about ±40 across. */
    private static final double LIGHTNING_WIDTH = 80.0;
    private static final double LIGHTNING_HEIGHT = 128.0;
    /** Network id of every portrait entity, the same for every job (the minecart renderer shifts a minecart by a hash of it). */
    private static final int SCENE_ID = -64;

    private EntityStudio12() {
    }

    static LegacyRenderBackend.Scene prepare(RenderTarget target) throws RenderFailure {
        String type = target.id;
        JsonElement declared = target.data.get("type");
        if (declared != null && declared.isJsonPrimitive() && declared.getAsJsonPrimitive().isString()) {
            type = declared.getAsString();
        }
        String key = Entities12.key(type);
        if (key == null) {
            throw new RenderFailure("unknown_target", "no entity type " + type + " in this version");
        }
        if ("Item".equals(key)) {
            throw new RenderFailure("unsupported", type + ": an item entity made by its type holds no item "
                    + "(the game would draw nothing)");
        }
        Minecraft mc = Game.mc();
        World world = mc.world;
        if (world == null || mc.player == null) {
            throw new RenderFailure("game_error", "the studio world is not open");
        }
        double x = Math.floor(mc.player.x) + 0.5;
        double z = Math.floor(mc.player.z) + 0.5;
        Entity entity;
        if (Entities12.LIGHTNING.equals(key)) {
            entity = new LightningBoltEntity(world, x, STUDIO_Y, z);
        } else if (PEARL.equals(key)) {
            // The game makes a pearl only when one is thrown, with its thrower; the studio's player is it.
            entity = new EnderPearlEntity(world, mc.player);
        } else {
            entity = Entities.createSilently(key, world);
        }
        if (entity == null) {
            throw new RenderFailure("unsupported", "the game cannot create a " + key + " from its type alone (no "
                    + "world-only constructor)");
        }
        if (entity instanceof FallingBlockEntity || entity instanceof PaintingEntity) {
            x = FIXED_X;
            z = FIXED_Z;
        }
        if (entity instanceof FallingBlockEntity) {
            FallingBlockEntity falling = (FallingBlockEntity) entity;
            if (falling.block == 0) {
                // Made by its type, a falling block holds air, which draws nothing; 1.3 to 1.5.2 read
                // an absent block as sand, the falling block of every later version's default: sand.
                falling.block = Block.SAND.id;
            }
        }
        try {
            entity.networkId = SCENE_ID;
            entity.setPositionAndAngles(x, STUDIO_Y, z, 0.0F, 0.0F);
            applyData(entity, target, x, z);
            pose(entity, target.camera);
        } catch (RenderFailure failure) {
            entity.remove();
            throw failure;
        } catch (RuntimeException failure) {
            entity.remove();
            throw new RenderFailure("game_error", "the game could not prepare " + target.id
                    + (target.variant == null ? "" : " " + target.variant) + ": " + failure + rootCause(failure),
                    failure);
        }
        return new EntityScene(entity, target.camera, target.glint);
    }

    private static void applyData(Entity entity, RenderTarget target, double x, double z) throws RenderFailure {
        JsonElement list = target.data.get("nbt");
        NbtCompound nbt = new NbtCompound();
        if (entity instanceof PaintingEntity) {
            // Made by its type, a painting has no motive yet and cannot write its data: its data is
            // written here, facing south (Dir 0) at the studio spot. Entity.readNbt reads Pos, Motion
            // and Rotation without a default (an absent list fails).
            nbt.put("Pos", doubles(x, STUDIO_Y, z));
            nbt.put("Motion", doubles(0.0, 0.0, 0.0));
            NbtList rotation = new NbtList();
            rotation.addElement(new NbtFloat("", 0.0F));
            rotation.addElement(new NbtFloat("", 0.0F));
            nbt.put("Rotation", rotation);
            nbt.putByte("Dir", (byte) 0);
            nbt.putInt("TileX", (int) Math.floor(x));
            nbt.putInt("TileY", (int) STUDIO_Y);
            nbt.putInt("TileZ", (int) Math.floor(z));
        } else if (entity instanceof LightningBoltEntity) {
            // The bolt has no saved data: only the seed matters.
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
                NbtElement parsed;
                try {
                    parsed = Snbt12.parse(fragment.getAsString());
                } catch (Exception e) {
                    throw new RenderFailure("unknown_target", target.id + ": the nbt fragment "
                            + fragment.getAsString() + " is not valid NBT: " + e.getMessage());
                }
                if (!(parsed instanceof NbtCompound)) {
                    throw new RenderFailure("unknown_target", target.id + ": the nbt fragment "
                            + fragment.getAsString() + " is not a compound tag");
                }
                merge(nbt, (NbtCompound) parsed);
            }
        }
        entity.readNbt(nbt);
    }

    private static NbtList doubles(double... values) {
        NbtList list = new NbtList();
        for (double value : values) {
            list.addElement(new NbtDouble("", value));
        }
        return list;
    }

    /** The innermost cause, for a failure the game wraps. */
    private static String rootCause(Throwable failure) {
        Throwable root = failure;
        while (root.getCause() != null && root.getCause() != root) {
            root = root.getCause();
        }
        return root == failure ? "" : " (cause: " + root + ")";
    }

    /** {@code NbtCompound.merge} of 1.8, which these versions lack: nested compounds merge, others replace. */
    private static void merge(NbtCompound into, NbtCompound from) {
        for (Object element : from.getValues()) {
            NbtElement value = (NbtElement) element;
            String key = value.getName();
            if (value instanceof NbtCompound && into.get(key) instanceof NbtCompound) {
                merge((NbtCompound) into.get(key), (NbtCompound) value);
            } else {
                into.put(key, value.copy());
            }
        }
    }

    /** The standard pose of a portrait, facing as {@code camera} says. */
    private static void pose(Entity entity, Camera camera) {
        float yaw = -camera.yawDegrees;
        if (entity instanceof PaintingEntity) {
            // The painting renderer turns a painting by +yaw, 1.8 by 180 - yaw (its hanging entities
            // took a new yaw convention): the yaw that turns it as 1.8 turns -camera.yaw, so that the
            // picture faces the camera as in the 1.8 and 1.5.2 agents.
            entity.yaw = 180.0F - yaw;
            entity.lastYaw = 180.0F - yaw;
        } else {
            entity.yaw = yaw;
            entity.lastYaw = yaw;
        }
        entity.pitch = 0.0F;
        entity.lastPitch = 0.0F;
        entity.prevX = entity.x;
        entity.prevY = entity.y;
        entity.prevZ = entity.z;
        entity.lastX = entity.x;
        entity.lastY = entity.y;
        entity.lastZ = entity.z;
        entity.extinguish();
        if (entity instanceof MobEntity) {
            MobEntity living = (MobEntity) entity;
            living.bodyYaw = yaw;
            living.lastBodyYaw = yaw;
            Era.headYaw(living, yaw);
            living.walkAnimationSpeed = 0.0F;
            living.lastWalkAnimationSpeed = 0.0F;
            living.walkAnimationProgress = 0.0F;
            living.attackAnimationProgress = 0.0F;
            living.lastAttackAnimationProgress = 0.0F;
            living.damagedTimer = 0;
            living.deathTicks = 0;
        }
        if (entity instanceof EnderCrystalEntity) {
            ((EnderCrystalEntity) entity).renderTicks = 0;
        } else if (entity instanceof LightningBoltEntity) {
            ((LightningBoltEntity) entity).seed = 0L;
        } else if (entity instanceof PrimedTntEntity) {
            // Made by its type, primed TNT has a fuse of 0: drawn swollen and all white. The renderer
            // flashes it white while fuse / 5 is even; 79 is a block lit one tick ago (lit = 80), plain.
            ((PrimedTntEntity) entity).fuseTimer = 79;
        } else if (entity instanceof EnderDragonEntity) {
            // The dragon's renderer turns it by the yaw of its body history, which its tick fills with
            // its own yaw; its model faces the other way from a mob's (180 - bodyYaw).
            EnderDragonEntity dragon = (EnderDragonEntity) entity;
            for (double[] segment : dragon.circularSegmentBuffer) {
                segment[0] = yaw + 180.0F;
                segment[1] = entity.y;
                segment[2] = 0.0;
            }
            dragon.latestSegment = 0;
            dragon.wingPosition = 0.0F;
            dragon.lastWingPosition = 0.0F;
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
         * primed TNT, the falling block, the ender crystal, the lightning bolt.
         */
        private final boolean worldAligned;

        EntityScene(Entity entity, Camera camera, String glint) {
            super(glint);
            this.entity = entity;
            this.camera = camera;
            worldAligned = entity instanceof PrimedTntEntity || entity instanceof FallingBlockEntity
                    || entity instanceof EnderCrystalEntity || entity instanceof LightningBoltEntity;
            if (entity instanceof LightningBoltEntity) {
                centreY = LIGHTNING_HEIGHT / 2.0;
                diagonal = Math.sqrt(2.0 * LIGHTNING_WIDTH * LIGHTNING_WIDTH + LIGHTNING_HEIGHT * LIGHTNING_HEIGHT);
            } else {
                Box box = entity.shape;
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
            EntityRenderDispatcher dispatcher = EntityRenderDispatcher.INSTANCE;
            float s = placement.unit * size;
            float savedYaw = dispatcher.cameraYaw;
            float savedPitch = dispatcher.cameraPitch;
            // The dragon renderer keeps the dragon it drew for the next boss bar: not the portrait's.
            EnderDragonEntity bossBarDragon = EnderDragonRenderer.dragon;
            boolean rendered;
            // The state the inventory screen draws its entity in (alpha test at 0.1, no blending), as
            // the 1.8 agent sets it: a pass drawn first in a frame must not depend on what the game's
            // frame left behind.
            GL11.glEnable(GL11.GL_ALPHA_TEST);
            GL11.glAlphaFunc(GL11.GL_GREATER, 0.1F);
            GL11.glDisable(GL11.GL_BLEND);
            GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
            GL11.glEnable(GL11.GL_COLOR_MATERIAL);
            // The canvas scale shrinks the normals: on for every pass, whatever the renderer does.
            GL11.glEnable(GL12.GL_RESCALE_NORMAL);
            GL11.glPushMatrix();
            try {
                // SurvivalInventoryScreen.renderEntity, with the canvas scale and the camera's angles.
                GL11.glTranslatef(size / 2.0F + placement.offsetX * size, size / 2.0F + placement.offsetY * size,
                        0.0F);
                GL11.glScalef(-s, s, s);
                GL11.glRotatef(180.0F, 0.0F, 0.0F, 1.0F);
                GL11.glRotatef(135.0F, 0.0F, 1.0F, 0.0F);
                Lighting.turnOn();
                GL11.glRotatef(-135.0F, 0.0F, 1.0F, 0.0F);
                GL11.glRotatef(camera.pitchDegrees, 1.0F, 0.0F, 0.0F);
                GL11.glTranslatef(0.0F, (float) -centreY, 0.0F);
                if (worldAligned) {
                    // The renderer ignores the yaw: turn the entity by the camera's yaw here, in the
                    // sense a mob turns when its yaw is -camera.yaw.
                    GL11.glRotatef(camera.yawDegrees, 0.0F, 1.0F, 0.0F);
                }
                dispatcher.cameraYaw = 180.0F;
                dispatcher.cameraPitch = camera.pitchDegrees;
                // render returns nothing and draws nothing without a renderer or a texture manager
                // (set while the world is drawn): both are checked first.
                rendered = dispatcher.getRenderer(drawn) != null && dispatcher.textureManager != null;
                if (rendered) {
                    dispatcher.render(drawn, 0.0, 0.0, 0.0, drawn.yaw, 1.0F);
                }
            } catch (RuntimeException failure) {
                throw new RenderFailure("game_error", "the game failed while drawing " + Entities12.id(
                        String.valueOf(Entities.getKey(drawn))) + ": " + failure, failure);
            } finally {
                dispatcher.cameraYaw = savedYaw;
                dispatcher.cameraPitch = savedPitch;
                EnderDragonRenderer.dragon = bossBarDragon;
                GL11.glPopMatrix();
                Lighting.turnOff();
                GL11.glDisable(GL12.GL_RESCALE_NORMAL);
                GLX.activeTexture(GLX.GL_TEXTURE1);
                GL11.glDisable(GL11.GL_TEXTURE_2D);
                GLX.activeTexture(GLX.GL_TEXTURE0);
            }
            if (!rendered) {
                throw new RenderFailure("unsupported", "the game has no renderer for this entity");
            }
        }
    }
}
