package io.github.kyoonit.mas.adapter.legacy12.mixin;

import net.minecraft.client.Minecraft;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;

/** The client object, which the game keeps in a private static field before 1.3. */
@Mixin(Minecraft.class)
public interface MinecraftAccessor {
    @Accessor("INSTANCE")
    static Minecraft mas$instance() {
        throw new AssertionError();
    }
}
