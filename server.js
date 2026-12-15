const express = require("express");
const http = require("http");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });

const PORT = process.env.PORT || 3000;
const ROOM_PASSWORD = process.env.ROOM_PASSWORD || "11/24/26";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!ROOM_PASSWORD) throw new Error("Missing ROOM_PASSWORD environment variable.");
if (!SUPABASE_URL) throw new Error("Missing SUPABASE_URL environment variable.");
if (!SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY environment variable.");

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => res.json({ ok: true }));

const onlineUsers = new Map();

async function loadState() {
  const [strokeResult, noteResult] = await Promise.all([
    supabase.from("canvas_strokes")
      .select("id,stroke")
      .order("id", { ascending: true })
      .limit(20000),
    supabase.from("notes")
      .select("id,text,kind,image,author,created_at")
      .order("created_at", { ascending: true })
  ]);

  if (strokeResult.error) throw strokeResult.error;
  if (noteResult.error) throw noteResult.error;

  return {
    strokes: (strokeResult.data || []).map(row => row.stroke),
    notes: (noteResult.data || []).map(row => ({
      id: row.id,
      text: row.text,
      kind: row.kind,
      image: row.image,
      author: row.author,
      createdAt: Number(row.created_at)
    }))
  };
}

function reportStorageError(socket, error, operation) {
  console.error(`Supabase ${operation} failed:`, error.message || error);
  socket.emit("storage-error", "We couldn't save that just now. Please try again.");
}

io.on("connection", (socket) => {
  socket.on("join-space", async ({ code, name } = {}) => {
    if (code !== ROOM_PASSWORD) {
      socket.emit("join-error", "That room code isn't correct.");
      return;
    }

    try {
      const initialState = await loadState();
      const safeName = String(name || "Someone").slice(0, 24);
      socket.data.joined = true;
      socket.data.name = safeName;
      socket.join("our-space");
      onlineUsers.set(socket.id, safeName);

      socket.emit("initial-state", initialState);
      io.to("our-space").emit("presence", {
        count: onlineUsers.size,
        names: [...onlineUsers.values()]
      });
    } catch (error) {
      reportStorageError(socket, error, "load");
      socket.emit("join-error", "We couldn't load your shared space. Please try again in a moment.");
    }
  });

  socket.on("stroke", async (stroke) => {
    if (!socket.data.joined || !validStroke(stroke)) return;
    try {
      const { error } = await supabase.from("canvas_strokes").insert({ stroke });
      if (error) throw error;

      // Keep the canvas bounded so the initial load stays quick.
      const { data: oldRows, error: oldRowsError } = await supabase
        .from("canvas_strokes")
        .select("id")
        .order("id", { ascending: false })
        .range(20000, 25000);
      if (oldRowsError) throw oldRowsError;
      if (oldRows && oldRows.length) {
        const { error: deleteError } = await supabase
          .from("canvas_strokes")
          .delete()
          .in("id", oldRows.map(row => row.id));
        if (deleteError) throw deleteError;
      }

      socket.to("our-space").emit("stroke", stroke);
    } catch (error) {
      reportStorageError(socket, error, "stroke save");
    }
  });

  socket.on("note:add", async (note) => {
    if (!socket.data.joined || !validNote(note)) return;

    const saved = {
      id: String(note.id).slice(0, 80),
      text: String(note.text).slice(0, 1000),
      kind: note.kind === "handwritten" ? "handwritten" : "typed",
      image: note.kind === "handwritten" ? note.image : null,
      author: socket.data.name,
      createdAt: Date.now()
    };

    try {
      const { error } = await supabase.from("notes").insert({
        id: saved.id,
        text: saved.text,
        kind: saved.kind,
        image: saved.image,
        author: saved.author,
        created_at: saved.createdAt
      });
      if (error) throw error;
      io.to("our-space").emit("note:add", saved);
    } catch (error) {
      reportStorageError(socket, error, "note save");
    }
  });

  socket.on("canvas:clear", async () => {
    if (!socket.data.joined) return;
    try {
      const { error } = await supabase.from("canvas_strokes").delete().gt("id", 0);
      if (error) throw error;
      io.to("our-space").emit("canvas:clear");
    } catch (error) {
      reportStorageError(socket, error, "canvas clear");
    }
  });

  socket.on("note:delete", async (id) => {
    if (!socket.data.joined) return;
    const noteId = String(id || "").slice(0, 80);
    try {
      const { error } = await supabase.from("notes").delete().eq("id", noteId);
      if (error) throw error;
      io.to("our-space").emit("note:delete", noteId);
    } catch (error) {
      reportStorageError(socket, error, "note delete");
    }
  });

  socket.on("disconnect", () => {
    onlineUsers.delete(socket.id);
    io.to("our-space").emit("presence", {
      count: onlineUsers.size,
      names: [...onlineUsers.values()]
    });
  });
});

function validStroke(s) {
  if (!s || typeof s !== "object") return false;
  return ["x0", "y0", "x1", "y1"].every(k => Number.isFinite(s[k]) && Math.abs(s[k]) <= 1)
    && typeof s.color === "string" && s.color.length <= 24
    && Number.isFinite(s.width) && s.width >= 1 && s.width <= 80
    && ["pen", "eraser"].includes(s.tool);
}

function validNote(n) {
  if (!n || typeof n !== "object" || typeof n.id !== "string"
      || typeof n.text !== "string" || n.text.length > 1000
      || !["typed", "handwritten"].includes(n.kind)) return false;

  if (n.kind === "handwritten") {
    return typeof n.image === "string"
      && n.image.startsWith("data:image/png;base64,")
      && n.image.length < 500000;
  }
  return true;
}

server.listen(PORT, () => {
  console.log(`Between Us is running on port ${PORT}`);
});
const express = require("express");
const http = require("http");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });

const PORT = process.env.PORT || 3000;
const ROOM_PASSWORD = process.env.ROOM_PASSWORD;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!ROOM_PASSWORD) throw new Error("Missing ROOM_PASSWORD environment variable.");
if (!SUPABASE_URL) throw new Error("Missing SUPABASE_URL environment variable.");
if (!SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY environment variable.");

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => res.json({ ok: true }));

const onlineUsers = new Map();

async function loadState() {
  const [strokeResult, noteResult] = await Promise.all([
    supabase.from("canvas_strokes")
      .select("id,stroke")
      .order("id", { ascending: true })
      .limit(20000),
    supabase.from("notes")
      .select("id,text,kind,image,author,created_at")
      .order("created_at", { ascending: true })
  ]);

  if (strokeResult.error) throw strokeResult.error;
  if (noteResult.error) throw noteResult.error;

  return {
    strokes: (strokeResult.data || []).map(row => row.stroke),
    notes: (noteResult.data || []).map(row => ({
      id: row.id,
      text: row.text,
      kind: row.kind,
      image: row.image,
      author: row.author,
      createdAt: Number(row.created_at)
    }))
  };
}

function reportStorageError(socket, error, operation) {
  console.error(`Supabase ${operation} failed:`, error.message || error);
  socket.emit("storage-error", "We couldn't save that just now. Please try again.");
}

io.on("connection", (socket) => {
  socket.on("join-space", async ({ code, name } = {}) => {
    if (code !== ROOM_PASSWORD) {
      socket.emit("join-error", "That room code isn't correct.");
      return;
    }

    try {
      const initialState = await loadState();
      const safeName = String(name || "Someone").slice(0, 24);
      socket.data.joined = true;
      socket.data.name = safeName;
      socket.join("our-space");
      onlineUsers.set(socket.id, safeName);

      socket.emit("initial-state", initialState);
      io.to("our-space").emit("presence", {
        count: onlineUsers.size,
        names: [...onlineUsers.values()]
      });
    } catch (error) {
      reportStorageError(socket, error, "load");
      socket.emit("join-error", "We couldn't load your shared space. Please try again in a moment.");
    }
  });

  socket.on("stroke", async (stroke) => {
    if (!socket.data.joined || !validStroke(stroke)) return;
    try {
      const { error } = await supabase.from("canvas_strokes").insert({ stroke });
      if (error) throw error;

      // Keep the canvas bounded so the initial load stays quick.
      const { data: oldRows, error: oldRowsError } = await supabase
        .from("canvas_strokes")
        .select("id")
        .order("id", { ascending: false })
        .range(20000, 25000);
      if (oldRowsError) throw oldRowsError;
      if (oldRows && oldRows.length) {
        const { error: deleteError } = await supabase
          .from("canvas_strokes")
          .delete()
          .in("id", oldRows.map(row => row.id));
        if (deleteError) throw deleteError;
      }

      socket.to("our-space").emit("stroke", stroke);
    } catch (error) {
      reportStorageError(socket, error, "stroke save");
    }
  });

  socket.on("note:add", async (note) => {
    if (!socket.data.joined || !validNote(note)) return;

    const saved = {
      id: String(note.id).slice(0, 80),
      text: String(note.text).slice(0, 1000),
      kind: note.kind === "handwritten" ? "handwritten" : "typed",
      image: note.kind === "handwritten" ? note.image : null,
      author: socket.data.name,
      createdAt: Date.now()
    };

    try {
      const { error } = await supabase.from("notes").insert({
        id: saved.id,
        text: saved.text,
        kind: saved.kind,
        image: saved.image,
        author: saved.author,
        created_at: saved.createdAt
      });
      if (error) throw error;
      io.to("our-space").emit("note:add", saved);
    } catch (error) {
      reportStorageError(socket, error, "note save");
    }
  });

  socket.on("canvas:clear", async () => {
    if (!socket.data.joined) return;
    try {
      const { error } = await supabase.from("canvas_strokes").delete().gt("id", 0);
      if (error) throw error;
      io.to("our-space").emit("canvas:clear");
    } catch (error) {
      reportStorageError(socket, error, "canvas clear");
    }
  });

  socket.on("note:delete", async (id) => {
    if (!socket.data.joined) return;
    const noteId = String(id || "").slice(0, 80);
    try {
      const { error } = await supabase.from("notes").delete().eq("id", noteId);
      if (error) throw error;
      io.to("our-space").emit("note:delete", noteId);
    } catch (error) {
      reportStorageError(socket, error, "note delete");
    }
  });

  socket.on("disconnect", () => {
    onlineUsers.delete(socket.id);
    io.to("our-space").emit("presence", {
      count: onlineUsers.size,
      names: [...onlineUsers.values()]
    });
  });
});

function validStroke(s) {
  if (!s || typeof s !== "object") return false;
  return ["x0", "y0", "x1", "y1"].every(k => Number.isFinite(s[k]) && Math.abs(s[k]) <= 1)
    && typeof s.color === "string" && s.color.length <= 24
    && Number.isFinite(s.width) && s.width >= 1 && s.width <= 80
    && ["pen", "eraser"].includes(s.tool);
}

function validNote(n) {
  if (!n || typeof n !== "object" || typeof n.id !== "string"
      || typeof n.text !== "string" || n.text.length > 1000
      || !["typed", "handwritten"].includes(n.kind)) return false;

  if (n.kind === "handwritten") {
    return typeof n.image === "string"
      && n.image.startsWith("data:image/png;base64,")
      && n.image.length < 500000;
  }
  return true;
}

server.listen(PORT, () => {
  console.log(`Between Us is running on port ${PORT}`);
});
