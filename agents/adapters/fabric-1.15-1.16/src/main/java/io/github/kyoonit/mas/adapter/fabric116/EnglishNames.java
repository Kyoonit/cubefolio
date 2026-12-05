package io.github.kyoonit.mas.adapter.fabric116;

/**
 * The game's {@code en_us} translations, in force for every text component while the enumeration
 * reads the names (so that names are English whatever the game's language), from
 * {@link GameCalls#englishNames}. The way a version loads a language and puts it in force differs
 * (1.16 injects a {@code ClientLanguage}, 1.15 forces the data of its single {@code Language}).
 */
public interface EnglishNames extends AutoCloseable {
    /** Whether the English translations hold {@code key}. */
    boolean has(String key);

    /** Puts back the language that was in force before. */
    @Override
    void close();
}
