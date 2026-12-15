const socket = io();
const $ = (id) => document.getElementById(id);

let displayName = "";
let joined = false;
let strokes = [];
let notes = [];
let activeTool = "pen";
let activeColor = "#51443f";
let brushSize = 5;
let drawing = false;
let lastPoint = null;
let noteKind = "typed";

const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const noteCanvas = $("note-canvas");
const nctx = noteCanvas.getContext("2d");

function resizeCanvas(target, context, redraw) {
  const rect = target.getBoundingClientRect();
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  target.width = Math.round(rect.width * ratio);
  target.height = Math.round(rect.height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (redraw) redraw();
}

function pointFromEvent(event, target) {
  const rect = target.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function normalizedPoint(point, target) {
  const rect = target.getBoundingClientRect();
  return { x: point.x / rect.width, y: point.y / rect.height };
}

function renderStroke(stroke) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = stroke.width;
  ctx.strokeStyle = stroke.tool === "eraser" ? "#fffdfa" : stroke.color;
  ctx.beginPath();
  ctx.moveTo(stroke.x0 * w, stroke.y0 * h);
  ctx.lineTo(stroke.x1 * w, stroke.y1 * h);
  ctx.stroke();
  ctx.restore();
}

function redrawCanvas() {
  ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  strokes.forEach(renderStroke);
  $("canvas-hint").classList.toggle("hidden", strokes.length > 0);
}

function resizeMainCanvas() {
  resizeCanvas(canvas, ctx, redrawCanvas);
}

function setCanvasSize() {
  resizeCanvas(noteCanvas, nctx, () => {});
  nctx.lineCap = "round";
  nctx.lineJoin = "round";
  nctx.strokeStyle = activeColor;
  nctx.lineWidth = 3;
}

window.addEventListener("resize", () => {
  resizeMainCanvas();
  setCanvasSize();
});

resizeMainCanvas();
setCanvasSize();

// Join the shared space.
$("join-form").addEventListener("submit", (event) => {
  event.preventDefault();

  displayName = $("name").value.trim();
  const roomCode = $("code").value.trim();
  const error = $("gate-error");

  error.textContent = "";

  if (!displayName || !roomCode) {
    error.textContent = "Please enter your name and room code.";
    return;
  }

  if (!socket.connected) {
    error.textContent = "Connecting to the shared space... Please try again in a moment.";
    return;
  }

  socket.emit("join-space", {
    code: roomCode,
    name: displayName
  });
});

socket.on("connect_error", () => {
  $("gate-error").textContent = "We couldn't connect to the shared space. Please refresh and try again.";
});

socket.on("join-error", (message) => {
  $("gate-error").textContent = message;
});

socket.on("storage-error", (message) => {
  $("stroke-status").textContent = message;
  $("gate-error").textContent = message;
});

socket.on("initial-state", (data) => {
  joined = true;
  strokes = Array.isArray(data.strokes) ? data.strokes : [];
  notes = Array.isArray(data.notes) ? data.notes : [];

  $("gate").classList.add("hidden");
  $("app").classList.remove("hidden");

  $("today").textContent = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric"
  }).format(new Date());

  resizeMainCanvas();
  renderNotes();
});

socket.on("presence", ({ count, names }) => {
  $("presence").textContent = count > 1
    ? "You two are here together"
    : "Just you for now";
});

socket.on("stroke", (stroke) => {
  strokes.push(stroke);
  renderStroke(stroke);
  $("canvas-hint").classList.add("hidden");
});

socket.on("canvas:clear", () => {
  strokes = [];
  redrawCanvas();
});

socket.on("note:add", (note) => {
  notes.push(note);
  renderNotes();
});

socket.on("note:delete", (id) => {
  notes = notes.filter(n => n.id !== id);
  renderNotes();
});

// Drawing tools.
function startDrawing(event) {
  if (!joined || event.button > 0) return;

  drawing = true;
  canvas.setPointerCapture(event.pointerId);
  lastPoint = pointFromEvent(event, canvas);
}

function moveDrawing(event) {
  if (!drawing || !lastPoint) return;

  const current = pointFromEvent(event, canvas);
  const a = normalizedPoint(lastPoint, canvas);
  const b = normalizedPoint(current, canvas);

  const stroke = {
    x0: a.x,
    y0: a.y,
    x1: b.x,
    y1: b.y,
    color: activeColor,
    width: brushSize,
    tool: activeTool
  };

  strokes.push(stroke);
  renderStroke(stroke);
  socket.emit("stroke", stroke);

  lastPoint = current;

  $("canvas-hint").classList.add("hidden");
  $("stroke-status").textContent = "A little something is taking shape";
}

function stopDrawing() {
  drawing = false;
  lastPoint = null;
}

canvas.addEventListener("pointerdown", startDrawing);
canvas.addEventListener("pointermove", moveDrawing);
canvas.addEventListener("pointerup", stopDrawing);
canvas.addEventListener("pointercancel", stopDrawing);

canvas.addEventListener("pointerleave", (e) => {
  if (e.buttons === 0) stopDrawing();
});

// Select drawing tools.
document.querySelectorAll("[data-tool]").forEach(button =>
  button.addEventListener("click", () => {
    activeTool = button.dataset.tool;

    document.querySelectorAll("[data-tool]").forEach(b =>
      b.classList.toggle("active", b === button)
    );
  })
);

// Select drawing colors.
document.querySelectorAll("[data-color]").forEach(button =>
  button.addEventListener("click", () => {
    activeColor = button.dataset.color;

    document.querySelectorAll("[data-color]").forEach(b =>
      b.classList.toggle("selected", b === button)
    );
  })
);

$("brush-size").addEventListener("input", e => {
  brushSize = Number(e.target.value);
});

$("clear-canvas").addEventListener("click", () => {
  if (confirm("Clear the shared canvas for both of you?")) {
    socket.emit("canvas:clear");
  }
});

// Switch between canvas and notes.
document.querySelectorAll("[data-tab]").forEach(button =>
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-tab]").forEach(b =>
      b.classList.toggle("active", b === button)
    );

    $("canvas-panel").classList.toggle(
      "hidden",
      button.dataset.tab !== "canvas"
    );

    $("notes-panel").classList.toggle(
      "hidden",
      button.dataset.tab !== "notes"
    );

    if (button.dataset.tab === "canvas") {
      resizeMainCanvas();
    } else {
      setCanvasSize();
    }
  })
);

// Switch between typed and handwritten notes.
document.querySelectorAll("[data-kind]").forEach(button =>
  button.addEventListener("click", () => {
    noteKind = button.dataset.kind;

    document.querySelectorAll("[data-kind]").forEach(b =>
      b.classList.toggle("active", b === button)
    );

    $("typed-composer").classList.toggle(
      "hidden",
      noteKind !== "typed"
    );

    $("hand-composer").classList.toggle(
      "hidden",
      noteKind !== "handwritten"
    );

    if (noteKind === "handwritten") {
      setCanvasSize();
    }
  })
);

// Handwritten note canvas.
let noteDrawing = false;
let noteLast = null;

function notePos(e) {
  return pointFromEvent(e, noteCanvas);
}

noteCanvas.addEventListener("pointerdown", e => {
  noteDrawing = true;
  noteCanvas.setPointerCapture(e.pointerId);
  noteLast = notePos(e);
});

noteCanvas.addEventListener("pointermove", e => {
  if (!noteDrawing) return;

  const p = notePos(e);

  nctx.beginPath();
  nctx.moveTo(noteLast.x, noteLast.y);
  nctx.lineTo(p.x, p.y);
  nctx.stroke();

  noteLast = p;
});

noteCanvas.addEventListener("pointerup", () => {
  noteDrawing = false;
  noteLast = null;
});

noteCanvas.addEventListener("pointercancel", () => {
  noteDrawing = false;
  noteLast = null;
});

$("note-undo").addEventListener("click", () => {
  nctx.clearRect(0, 0, noteCanvas.width, noteCanvas.height);
});

// Send a note.
$("send-note").addEventListener("click", () => {
  if (!joined) return;

  let text = "";
  let image = null;

  if (noteKind === "typed") {
    text = $("note-text").value.trim();
    if (!text) return;
  } else {
    image = noteCanvas.toDataURL("image/png");

    // A blank canvas is not a note.
    const pixels = nctx.getImageData(
      0,
      0,
      noteCanvas.width,
      noteCanvas.height
    ).data;

    if (!pixels.some((v, i) => i % 4 === 3 && v > 0)) return;

    text = "A handwritten note";
  }

  socket.emit("note:add", {
    id: (
      crypto.randomUUID
        ? crypto.randomUUID()
        : String(Date.now()) + Math.random()
    ),
    text,
    kind: noteKind,
    image
  });

  $("note-text").value = "";
  nctx.clearRect(0, 0, noteCanvas.width, noteCanvas.height);
});

// Display saved notes.
function renderNotes() {
  $("note-count").textContent = notes.length;

  $("notes-subtitle").textContent = notes.length
    ? `${notes.length} little ${notes.length === 1 ? "thing" : "things"} to remember`
    : "A collection of little things";

  const list = $("notes-list");
  list.innerHTML = "";

  if (!notes.length) {
    list.innerHTML =
      '<div class="empty-notes">Your little notes will live here. ♡</div>';
    return;
  }

  [...notes]
    .sort((a, b) => b.createdAt - a.createdAt)
    .forEach(note => {
      const card = document.createElement("article");
      card.className = "note-card";

      if (note.kind === "handwritten" && note.image) {
        const img = document.createElement("img");
        img.className = "note-image";
        img.src = note.image;
        img.alt = "Handwritten note";
        card.appendChild(img);
      } else {
        const body = document.createElement("div");
        body.className = "note-text";
        body.textContent = note.text;
        card.appendChild(body);
      }

      const meta = document.createElement("div");
      meta.className = "note-meta";

      const date = new Date(note.createdAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit"
      });

      const by = document.createElement("span");
      by.textContent = `${note.author} · ${date}`;

      const del = document.createElement("button");
      del.className = "delete-note";
      del.textContent = "×";
      del.title = "Delete note";

      del.addEventListener("click", () => {
        if (confirm("Delete this note for both of you?")) {
          socket.emit("note:delete", note.id);
        }
      });

      meta.append(by, del);
      card.appendChild(meta);
      list.appendChild(card);
    });
}
