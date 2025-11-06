const express = require("express");
const cors = require("cors");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const morgan = require("morgan");
const Database = require("better-sqlite3");
const { v4: uuidv4 } = require("uuid");

const PORT = process.env.PORT || 3000;
const NOTE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_NOTE_LENGTH = 1000;
const MAX_TITLE_LENGTH = 120;
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_TOTAL_STORAGE_BYTES = 100 * 1024 * 1024; // 100 MB cap across all active notes

const toAbsolute = (maybeRelative) => {
  if (!maybeRelative) {
    return undefined;
  }
  return path.isAbsolute(maybeRelative)
    ? maybeRelative
    : path.resolve(__dirname, maybeRelative);
};

const resolveDir = (envValue, fallbackRelative) =>
  toAbsolute(envValue) || path.resolve(__dirname, fallbackRelative);

const resolveFile = (envValue, fallbackDir, fallbackName) => {
  if (!envValue) {
    return path.join(fallbackDir, fallbackName);
  }
  return toAbsolute(envValue) || path.join(fallbackDir, fallbackName);
};

const ensureDir = (dirPath) => {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
};

const DATA_DIR = resolveDir(process.env.NOTES_DATA_DIR, "../data");
const UPLOAD_DIR = resolveDir(process.env.NOTES_UPLOADS_DIR, "../uploads");
const DB_FILE = resolveFile(process.env.NOTES_DB_FILE, DATA_DIR, "notes.db");
const CLIENT_BUILD_DIR = resolveDir(
  process.env.CLIENT_BUILD_DIR,
  "../client/dist"
);

ensureDir(DATA_DIR);
ensureDir(UPLOAD_DIR);
ensureDir(path.dirname(DB_FILE));

const removeUploadedFile = (file, { silent = false } = {}) => {
  if (!file) {
    return;
  }

  const filename =
    typeof file === "string"
      ? path.basename(file)
      : file.filename || path.basename(file.path || "");

  if (!filename) {
    return;
  }

  const targetPath = path.join(UPLOAD_DIR, filename);

  fs.promises.unlink(targetPath).catch((err) => {
    if (!silent && err.code !== "ENOENT") {
      console.warn(`Failed to remove file ${targetPath}:`, err);
    }
  });
};

const db = new Database(DB_FILE);

db.prepare(
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    title TEXT,
    content TEXT,
    color TEXT,
    file_path TEXT,
    file_original_name TEXT,
    file_mime_type TEXT,
    file_size INTEGER,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );`
).run();

const cleanupExpiredNotes = () => {
  const now = Date.now();
  const selectStmt = db.prepare(
    "SELECT id, file_path FROM notes WHERE expires_at <= ?"
  );
  const expiredNotes = selectStmt.all(now);

  if (expiredNotes.length === 0) {
    return;
  }

  const deleteStmt = db.prepare("DELETE FROM notes WHERE id = ?");

  for (const note of expiredNotes) {
    deleteStmt.run(note.id);
    if (note.file_path) {
      removeUploadedFile(note.file_path);
    }
  }
};

setInterval(cleanupExpiredNotes, 60 * 1000).unref();
cleanupExpiredNotes();

const app = express();

app.use(cors());
app.use(express.json());
app.use(morgan("dev"));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "5m" }));

const storage = multer.diskStorage({
  destination: (_, __, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  },
});

const allowedMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/aac",
  "video/mp4",
  "application/pdf",
  "text/plain",
]);

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
  fileFilter: (_, file, cb) => {
    if (allowedMimeTypes.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          "Unsupported file type. Allowed: images, mp3, wav, mp4, pdf, plain text."
        )
      );
    }
  },
});

const insertNoteStmt = db.prepare(
  `INSERT INTO notes (
    id, title, content, color, file_path, file_original_name,
    file_mime_type, file_size, expires_at, created_at
  ) VALUES (
    @id, @title, @content, @color, @file_path, @file_original_name,
    @file_mime_type, @file_size, @expires_at, @created_at
  )`
);

const listNotesStmt = db.prepare(
  `SELECT id, title, content, color, file_path, file_original_name,
    file_mime_type, file_size, expires_at, created_at
   FROM notes
   WHERE expires_at > ?
   ORDER BY created_at DESC`
);

const deleteNoteStmt = db.prepare("DELETE FROM notes WHERE id = ?");
const totalStorageStmt = db.prepare(
  `SELECT IFNULL(SUM(
      IFNULL(file_size, 0) +
      LENGTH(COALESCE(title, '')) +
      LENGTH(COALESCE(content, ''))
    ), 0) AS total_bytes
   FROM notes
   WHERE expires_at > ?`
);
const nextExpirationStmt = db.prepare(
  `SELECT MIN(expires_at) AS next_expiration
   FROM notes
   WHERE expires_at > ?`
);

app.get("/api/health", (_, res) => {
  res.json({ status: "ok", serverTime: Date.now() });
});

app.get("/api/notes", (_, res) => {
  cleanupExpiredNotes();
  const now = Date.now();
  const notes = listNotesStmt.all(now).map((note) => {
    const timeLeftMs = note.expires_at - now;
    return {
      ...note,
      expiresInSeconds: Math.max(0, Math.floor(timeLeftMs / 1000)),
      fileUrl: note.file_path ? `/uploads/${path.basename(note.file_path)}` : null,
    };
  });
  res.json(notes);
});

app.post("/api/notes", upload.single("attachment"), (req, res) => {
  cleanupExpiredNotes();
  const { title = "", content = "", color = "#f4f5f7" } = req.body;
  const trimmedTitle = title.trim().slice(0, MAX_TITLE_LENGTH);
  const trimmedContent = content.trim();

  if (!trimmedTitle && !trimmedContent && !req.file) {
    return res.status(400).json({
      error: "Note must include a title, content, or an attachment.",
    });
  }

  if (trimmedContent.length > MAX_NOTE_LENGTH) {
    removeUploadedFile(req.file, { silent: true });
    return res.status(400).json({
      error: `Note content exceeds ${MAX_NOTE_LENGTH} characters.`,
    });
  }

  const now = Date.now();
  const titleBytes = Buffer.byteLength(trimmedTitle, "utf8");
  const contentBytes = Buffer.byteLength(trimmedContent, "utf8");
  const attachmentBytes = req.file ? req.file.size : 0;
  const newNoteBytes = titleBytes + contentBytes + attachmentBytes;

  const { total_bytes: currentBytes = 0 } =
    totalStorageStmt.get(now) || {};

  if (currentBytes + newNoteBytes > MAX_TOTAL_STORAGE_BYTES) {
    removeUploadedFile(req.file, { silent: true });

    const { next_expiration: nextExpiration } =
      nextExpirationStmt.get(now) || {};
    const waitSeconds =
      nextExpiration && nextExpiration > now
        ? Math.max(0, Math.ceil((nextExpiration - now) / 1000))
        : Math.ceil(NOTE_TTL_MS / 1000);

    res.set("Retry-After", String(waitSeconds));
    return res.status(429).json({
      error: `Storage limit reached (100 MB across all notes). Please wait about ${formatDuration(
        waitSeconds
      )} for older notes to expire.`,
      retryAfterSeconds: waitSeconds,
    });
  }

  const note = {
    id: uuidv4(),
    title: trimmedTitle,
    content: trimmedContent,
    color,
    file_path: req.file ? req.file.filename : null,
    file_original_name: req.file ? req.file.originalname : null,
    file_mime_type: req.file ? req.file.mimetype : null,
    file_size: req.file ? req.file.size : null,
    expires_at: now + NOTE_TTL_MS,
    created_at: now,
  };

  try {
    insertNoteStmt.run(note);
  } catch (error) {
    removeUploadedFile(req.file, { silent: true });
    console.error("Failed to insert note", error);
    return res.status(500).json({ error: "Failed to save note." });
  }

  res.status(201).json({
    ...note,
    expiresInSeconds: Math.floor(NOTE_TTL_MS / 1000),
    fileUrl: note.file_path ? `/uploads/${path.basename(note.file_path)}` : null,
  });
});

app.delete("/api/notes/:id", (req, res) => {
  const { id } = req.params;
  const note = db.prepare("SELECT file_path FROM notes WHERE id = ?").get(id);
  if (!note) {
    return res.status(404).json({ error: "Note not found." });
  }

  deleteNoteStmt.run(id);

  if (note.file_path) {
    removeUploadedFile(note.file_path);
  }

  res.status(204).send();
});

if (fs.existsSync(CLIENT_BUILD_DIR)) {
  app.use(express.static(CLIENT_BUILD_DIR));
  app.get(/^\/(?!api|uploads).*/, (_, res) => {
    res.sendFile(path.join(CLIENT_BUILD_DIR, "index.html"));
  });
}

app.use((err, req, res, _next) => {
  console.error(err);
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res
        .status(400)
        .json({ error: `Attachment exceeds ${MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB.` });
    }
    return res.status(400).json({ error: err.message });
  }
  res.status(400).json({ error: err.message || "Unknown error." });
});

app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});

function formatDuration(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins <= 0) {
    return `${secs}s`;
  }
  return `${mins}m ${secs.toString().padStart(2, "0")}s`;
}
