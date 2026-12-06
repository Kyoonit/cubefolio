package io.github.kyoonit.mas.adapter.legacy15;

import java.util.List;
import net.minecraft.enchantment.Enchantment;
import net.minecraft.item.Item;
import net.minecraft.item.ItemStack;
import net.minecraft.nbt.NbtList;

/**
 * The enchanted book, from 1.4.6 (shared folder {@code src/since146}; {@code src/before146} has the
 * same class for the versions without it): the search tab lists one per enchantment and level.
 */
final class Books {
    private Books() {
    }

    static boolean isEnchantedBook(Item item) {
        return item == Item.ENCHANTED_BOOK;
    }

    /** The books {@code CreativeInventoryScreen.search} adds after the items of the tabs. */
    static void addEnchantedBooks(List<ItemStack> list) {
        for (Enchantment enchantment : Enchantment.BY_ID) {
            if (enchantment != null && enchantment.category != null) {
                Item.ENCHANTED_BOOK.addToCreativeMenu(enchantment, list);
            }
        }
    }

    static NbtList storedEnchantments(ItemStack stack) {
        return Item.ENCHANTED_BOOK.getStoredEnchantments(stack);
    }
}
