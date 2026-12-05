package io.github.kyoonit.mas.adapter.legacy15;

import java.util.List;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NbtList;

/**
 * No enchanted book before 1.4.6 (shared folder {@code src/before146}; {@code src/since146} has the
 * same class for the versions with it): the search tab lists the items of the tabs only.
 */
final class Books {
    private Books() {
    }

    static boolean isEnchantedBook(Item item) {
        return false;
    }

    static void addEnchantedBooks(List<ItemStack> list) {
    }

    static NbtList storedEnchantments(ItemStack stack) {
        return null;
    }
}
