package io.github.kyoonit.mas.protocol;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** {@code hello}: first message of the agent, with the session token and what it can do. */
public final class HelloBody implements MessageBody {
    /** The capture agent: adapter family, build version and render revision. */
    public static final class Agent {
        public final String family;
        public final String version;
        /** Raised by the adapter each time a code change alters the images it produces. */
        public final long renderRevision;

        public Agent(String family, String version, long renderRevision) {
            this.family = family;
            this.version = version;
            this.renderRevision = renderRevision;
        }

        static Agent read(Fields f) throws Fields.InvalidFieldException {
            return new Agent(f.nonEmpty("family"), f.nonEmpty("version"), f.integer("renderRevision", 0, Long.MAX_VALUE));
        }

        JsonObject toJson() {
            JsonObject json = new JsonObject();
            json.addProperty("family", family);
            json.addProperty("version", version);
            json.addProperty("renderRevision", renderRevision);
            return json;
        }
    }

    /** The running game. */
    public static final class Game {
        public final String version;
        public final String loader;
        public final String javaVersion;

        public Game(String version, String loader, String javaVersion) {
            this.version = version;
            this.loader = loader;
            this.javaVersion = javaVersion;
        }

        static Game read(Fields f) throws Fields.InvalidFieldException {
            return new Game(f.nonEmpty("version"), f.nonEmpty("loader"), f.nonEmpty("javaVersion"));
        }

        JsonObject toJson() {
            JsonObject json = new JsonObject();
            json.addProperty("version", version);
            json.addProperty("loader", loader);
            json.addProperty("javaVersion", javaVersion);
            return json;
        }
    }

    /** The graphics backend and the card, as the game reports them. */
    public static final class Gpu {
        /** One of {@link Protocol#GPU_BACKENDS}. */
        public final String backend;
        public final String vendor;
        public final String renderer;

        public Gpu(String backend, String vendor, String renderer) {
            this.backend = backend;
            this.vendor = vendor;
            this.renderer = renderer;
        }

        static Gpu read(Fields f) throws Fields.InvalidFieldException {
            return new Gpu(f.oneOf("backend", Protocol.GPU_BACKENDS), f.string("vendor"), f.string("renderer"));
        }

        JsonObject toJson() {
            JsonObject json = new JsonObject();
            json.addProperty("backend", backend);
            json.addProperty("vendor", vendor);
            json.addProperty("renderer", renderer);
            return json;
        }
    }

    /** What the adapter supports. */
    public static final class Capabilities {
        public final boolean inventory;
        public final boolean blockstate;
        public final boolean entity;
        public final boolean variants;
        public final boolean hiddenWindow;
        public final boolean directAlpha;
        /** Largest render target, in pixels. */
        public final long maxCanvas;

        public Capabilities(boolean inventory, boolean blockstate, boolean entity, boolean variants,
                boolean hiddenWindow, boolean directAlpha, long maxCanvas) {
            this.inventory = inventory;
            this.blockstate = blockstate;
            this.entity = entity;
            this.variants = variants;
            this.hiddenWindow = hiddenWindow;
            this.directAlpha = directAlpha;
            this.maxCanvas = maxCanvas;
        }

        static Capabilities read(Fields f) throws Fields.InvalidFieldException {
            return new Capabilities(f.bool("inventory"), f.bool("blockstate"), f.bool("entity"), f.bool("variants"),
                    f.bool("hiddenWindow"), f.bool("directAlpha"), f.integer("maxCanvas", 1, Long.MAX_VALUE));
        }

        JsonObject toJson() {
            JsonObject json = new JsonObject();
            json.addProperty("inventory", inventory);
            json.addProperty("blockstate", blockstate);
            json.addProperty("entity", entity);
            json.addProperty("variants", variants);
            json.addProperty("hiddenWindow", hiddenWindow);
            json.addProperty("directAlpha", directAlpha);
            json.addProperty("maxCanvas", maxCanvas);
            return json;
        }
    }

    public final String token;
    /** Protocol versions the agent speaks, at least one. */
    public final List<Long> protocol;
    public final Agent agent;
    public final Game game;
    public final Gpu gpu;
    public final Capabilities capabilities;

    public HelloBody(String token, List<Long> protocol, Agent agent, Game game, Gpu gpu, Capabilities capabilities) {
        this.token = token;
        this.protocol = Collections.unmodifiableList(new ArrayList<Long>(protocol));
        this.agent = agent;
        this.game = game;
        this.gpu = gpu;
        this.capabilities = capabilities;
    }

    static HelloBody read(Fields f) throws Fields.InvalidFieldException {
        return new HelloBody(f.nonEmpty("token"), f.integers("protocol", 1, 1), Agent.read(f.object("agent")),
                Game.read(f.object("game")), Gpu.read(f.object("gpu")), Capabilities.read(f.object("capabilities")));
    }

    @Override
    public String type() {
        return "hello";
    }

    @Override
    public JsonObject toJson() {
        JsonObject json = new JsonObject();
        json.addProperty("token", token);
        JsonArray versions = new JsonArray();
        for (Long version : protocol) {
            versions.add(new JsonPrimitive(version));
        }
        json.add("protocol", versions);
        json.add("agent", agent.toJson());
        json.add("game", game.toJson());
        json.add("gpu", gpu.toJson());
        json.add("capabilities", capabilities.toJson());
        return json;
    }
}
