package io.github.kyoonit.mas.adapter.legacy114;

import com.mojang.blaze3d.pipeline.RenderTarget;
import com.mojang.blaze3d.platform.GLX;
import com.mojang.blaze3d.platform.GlStateManager;
import com.mojang.blaze3d.platform.Lighting;
import net.minecraft.client.Minecraft;

/**
 * The game's GL state calls the adapter makes, for Minecraft 1.14 to 1.14.4 (source variant mc1140,
 * D-57). Every state change goes through the game's {@link GlStateManager} so that its cache stays
 * true; only the names differ from 1.13 (and the package: {@code com.mojang.blaze3d.platform}
 * here, {@code net.minecraft.client.render.platform} in 1.13).
 */
final class Gl {
    private Gl() {
    }

    static void pushMatrix() {
        GlStateManager.pushMatrix();
    }

    static void popMatrix() {
        GlStateManager.popMatrix();
    }

    static void loadIdentity() {
        GlStateManager.loadIdentity();
    }

    static void matrixMode(int mode) {
        GlStateManager.matrixMode(mode);
    }

    static void ortho(double left, double right, double bottom, double top, double near, double far) {
        GlStateManager.ortho(left, right, bottom, top, near, far);
    }

    static void translate(float x, float y, float z) {
        GlStateManager.translate(x, y, z);
    }

    static void scale(float x, float y, float z) {
        GlStateManager.scale(x, y, z);
    }

    static void rotate(float angle, float x, float y, float z) {
        GlStateManager.rotate(angle, x, y, z);
    }

    static void enableDepthTest() {
        GlStateManager.enableDepth();
    }

    static void depthFunc(int func) {
        GlStateManager.depthFunc(func);
    }

    static void depthMask(boolean mask) {
        GlStateManager.depthMask(mask);
    }

    static void disableFog() {
        GlStateManager.disableFog();
    }

    static void enableCull() {
        GlStateManager.enableCull();
    }

    static void activeTexture(int unit) {
        GlStateManager.activeTexture(unit);
    }

    static void enableTexture() {
        GlStateManager.enableBoundTexture();
    }

    static void disableTexture() {
        GlStateManager.disableBoundTexture();
    }

    static void color(float r, float g, float b, float a) {
        GlStateManager.color(r, g, b, a);
    }

    static void enableRescaleNormal() {
        GlStateManager.enableRescaleNormal();
    }

    static void disableRescaleNormal() {
        GlStateManager.disableRescaleNormal();
    }

    static void enableAlphaTest() {
        GlStateManager.enableAlphaFunc();
    }

    static void alphaFunc(int func, float ref) {
        GlStateManager.alphaFunc(func, ref);
    }

    static void enableBlend() {
        GlStateManager.enableBlend();
    }

    static void disableBlend() {
        GlStateManager.disableBlend();
    }

    static void blendFunc(int source, int destination) {
        GlStateManager.blendFunc(source, destination);
    }

    static void blendFuncSeparate(int sourceRgb, int destinationRgb, int sourceAlpha, int destinationAlpha) {
        GlStateManager.blendFunc(sourceRgb, destinationRgb, sourceAlpha, destinationAlpha);
    }

    static void enableColorMaterial() {
        GlStateManager.enableColorMaterial();
    }

    static void enableLighting() {
        GlStateManager.enableLighting();
    }

    /** {@code Lighting.turnOff}: the fixed-function lights off. */
    static void lightingOff() {
        Lighting.turnOff();
    }

    /** {@code Lighting.turnOn}: the two world lights the inventory screen gives its entity. */
    static void lightingOn() {
        Lighting.turnOn();
    }

    /** {@code Lighting.turnOnGui}: the lights of the inventory slots. */
    static void lightingGui() {
        Lighting.turnOnGui();
    }

    static int texture0() {
        return GLX.GL_TEXTURE0;
    }

    static int texture1() {
        return GLX.GL_TEXTURE1;
    }

    /**
     * Whether the game draws into framebuffer objects (an off-screen target needs one): always since
     * 1.14, which no longer has a path without them.
     */
    static boolean framebuffers() {
        return true;
    }

    static Target target(int size) {
        return new Target(size);
    }

    /** One of the game's off-screen targets ({@link RenderTarget}: RGBA8 colour, depth renderbuffer). */
    static final class Target {
        private final RenderTarget target;

        private Target(int size) {
            // RenderTarget(width, height, useDepth, macOs) creates the colour texture and the depth buffer
            // and throws on an incomplete framebuffer; the last flag is the one the game gives its own.
            target = new RenderTarget(size, size, true, Minecraft.IS_MAC);
        }

        void setFilterMode(int mode) {
            target.setFilterMode(mode);
        }

        /** Clears colour and depth to the given colour; leaves the target bound. */
        void clear(float r, float g, float b, float a) {
            target.setClearColor(r, g, b, a);
            target.clear(Minecraft.IS_MAC);
        }

        void bindWrite(boolean viewport) {
            target.bindWrite(viewport);
        }

        void destroy() {
            target.destroyBuffers();
        }
    }
}
