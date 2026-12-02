package io.github.kyoonit.mas.adapter.legacy112.mixin;

import java.util.Map;
import net.minecraft.client.render.item.ItemModelShaper;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.gen.Accessor;
import org.spongepowered.asm.mixin.gen.Invoker;

/** Reads which model the game registered for an item stack (render hint of an entry). */
@Mixin(ItemModelShaper.class)
public interface ItemModelShaperAccessor {
    /** Model by {@code index(item, meta)}. */
    @Accessor("modelLocations")
    Map<?, ?> mas$modelLocations();

    /** Location providers by item, for the items whose model depends on the stack. */
    @Accessor("modelProviders")
    Map<?, ?> mas$modelProviders();

    @Invoker("index")
    int mas$index(Item item, int metadata);

    @Invoker("getModelMetadata")
    int mas$modelMetadata(ItemStack stack);
}
