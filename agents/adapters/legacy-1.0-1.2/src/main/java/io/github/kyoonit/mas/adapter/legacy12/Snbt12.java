package io.github.kyoonit.mas.adapter.legacy12;

import net.minecraft.nbt.NbtByte;
import net.minecraft.nbt.NbtCompound;
import net.minecraft.nbt.NbtDouble;
import net.minecraft.nbt.NbtElement;
import net.minecraft.nbt.NbtFloat;
import net.minecraft.nbt.NbtInt;
import net.minecraft.nbt.NbtList;
import net.minecraft.nbt.NbtLong;
import net.minecraft.nbt.NbtShort;
import net.minecraft.nbt.NbtString;

/**
 * Reads the text form of NBT the entity catalogs use ({@code {Color:3b}}, {@code {Motive:"Kebab"}},
 * {@code {Size:1}}), which Minecraft 1.0 to 1.2.5 cannot read: its text form ({@code JsonToNBT}) came with
 * 1.7. The subset of 1.8's reader the catalogs need: compounds, lists, quoted and bare strings,
 * numbers with the suffixes {@code b s L f d} (an integer without suffix is an int, a decimal a
 * double). Anything else is refused, never guessed.
 */
final class Snbt12 {
    private final String text;
    private int at;

    private Snbt12(String text) {
        this.text = text;
    }

    /** Parses one value; the whole text must be that value. */
    static NbtElement parse(String text) {
        Snbt12 reader = new Snbt12(text);
        NbtElement value = reader.value("");
        reader.skipSpace();
        if (reader.at != text.length()) {
            throw reader.error("unexpected text after the value");
        }
        return value;
    }

    private NbtElement value(String name) {
        skipSpace();
        if (at >= text.length()) {
            throw error("a value is missing");
        }
        char c = text.charAt(at);
        if (c == '{') {
            return compound(name);
        } else if (c == '[') {
            return list(name);
        } else if (c == '"') {
            return new NbtString(name, quoted());
        }
        return scalar(name, bare());
    }

    private NbtCompound compound(String name) {
        NbtCompound compound = new NbtCompound(name);
        at++; // {
        skipSpace();
        if (peek() == '}') {
            at++;
            return compound;
        }
        while (true) {
            skipSpace();
            String key = peek() == '"' ? quoted() : bare();
            if (key.isEmpty()) {
                throw error("a key is missing");
            }
            skipSpace();
            expect(':');
            compound.put(key, value(key));
            skipSpace();
            char c = next();
            if (c == '}') {
                return compound;
            }
            if (c != ',') {
                throw error("',' or '}' expected");
            }
        }
    }

    private NbtList list(String name) {
        NbtList list = new NbtList(name);
        at++; // [
        skipSpace();
        if (peek() == ']') {
            at++;
            return list;
        }
        byte type = -1;
        while (true) {
            NbtElement element = value("");
            if (type == -1) {
                type = element.getType();
            } else if (element.getType() != type) {
                throw error("a list holds values of one type only");
            }
            list.addElement(element);
            skipSpace();
            char c = next();
            if (c == ']') {
                return list;
            }
            if (c != ',') {
                throw error("',' or ']' expected");
            }
        }
    }

    private NbtElement scalar(String name, String word) {
        if (word.isEmpty()) {
            throw error("a value is missing");
        }
        char last = Character.toLowerCase(word.charAt(word.length() - 1));
        String digits = word.substring(0, word.length() - 1);
        try {
            if (word.matches("-?\\d+[bB]")) {
                return new NbtByte(name, Byte.parseByte(digits));
            } else if (word.matches("-?\\d+[sS]")) {
                return new NbtShort(name, Short.parseShort(digits));
            } else if (word.matches("-?\\d+[lL]")) {
                return new NbtLong(name, Long.parseLong(digits));
            } else if (word.matches("-?(\\d+\\.?\\d*|\\.\\d+)[fF]")) {
                return new NbtFloat(name, Float.parseFloat(digits));
            } else if (word.matches("-?(\\d+\\.?\\d*|\\.\\d+)[dD]")) {
                return new NbtDouble(name, Double.parseDouble(digits));
            } else if (word.matches("-?\\d+")) {
                return new NbtInt(name, Integer.parseInt(word));
            } else if (word.matches("-?(\\d+\\.\\d*|\\.\\d+)")) {
                return new NbtDouble(name, Double.parseDouble(word));
            }
        } catch (NumberFormatException e) {
            throw error("the number " + word + " is out of range");
        }
        if (last == '.' || Character.isDigit(word.charAt(0)) || word.charAt(0) == '-') {
            throw error("the number " + word + " is not valid");
        }
        return new NbtString(name, word);
    }

    private String quoted() {
        at++; // "
        StringBuilder out = new StringBuilder();
        while (at < text.length()) {
            char c = text.charAt(at++);
            if (c == '\\') {
                if (at >= text.length()) {
                    break;
                }
                out.append(text.charAt(at++));
            } else if (c == '"') {
                return out.toString();
            } else {
                out.append(c);
            }
        }
        throw error("a string is not closed");
    }

    private String bare() {
        int start = at;
        while (at < text.length()) {
            char c = text.charAt(at);
            if (Character.isLetterOrDigit(c) || c == '_' || c == '-' || c == '.' || c == '+') {
                at++;
            } else {
                break;
            }
        }
        return text.substring(start, at);
    }

    private void skipSpace() {
        while (at < text.length() && Character.isWhitespace(text.charAt(at))) {
            at++;
        }
    }

    private char peek() {
        return at < text.length() ? text.charAt(at) : '\0';
    }

    private char next() {
        if (at >= text.length()) {
            throw error("the text ends too early");
        }
        return text.charAt(at++);
    }

    private void expect(char c) {
        if (next() != c) {
            at--;
            throw error("'" + c + "' expected");
        }
    }

    private IllegalArgumentException error(String message) {
        return new IllegalArgumentException(message + " at " + at + " in " + text);
    }
}
