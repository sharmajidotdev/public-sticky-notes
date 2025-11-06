import { useCallback, useEffect, useMemo, useState } from "react";
import "./App.css";

const API_BASE = import.meta.env.DEV ? "http://localhost:3000" : "";
const MAX_NOTE_LENGTH = 1000;
const MAX_FILE_SIZE_MB = 10;
const MAX_TOTAL_STORAGE_MB = 100;
const COLOR_PALETTE = [
  "#fef9c3",
  "#cffafe",
  "#e0f2fe",
  "#fce7f3",
  "#fae8ff",
  "#d9f99d",
  "#fde68a",
  "#f1f5f9",
];

function App() {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [noteForm, setNoteForm] = useState({
    title: "",
    content: "",
    color: COLOR_PALETTE[0],
    attachment: null,
  });
  const [now, setNow] = useState(Date.now());

  const refreshNotes = useCallback(async () => {
    try {
      setFetchError("");
      const res = await fetch(`${API_BASE}/api/notes`);
      if (!res.ok) {
        throw new Error("Failed to load notes");
      }
      const data = await res.json();
      const normalized = Array.isArray(data)
        ? data.map((note) => ({
            ...note,
            fileUrl: note.fileUrl ? `${API_BASE}${note.fileUrl}` : null,
          }))
        : [];
      setNotes(normalized);
    } catch (error) {
      console.error(error);
      setFetchError("We could not load the shared notes right now.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshNotes();
    const intervalId = setInterval(() => {
      void refreshNotes();
    }, 15000);
    const tickId = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(intervalId);
      clearInterval(tickId);
    };
  }, [refreshNotes]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (noteForm.content.trim().length > MAX_NOTE_LENGTH) {
      setSubmitError(`Notes cannot exceed ${MAX_NOTE_LENGTH} characters.`);
      return;
    }

    if (noteForm.attachment && noteForm.attachment.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      setSubmitError(`Attachments must be under ${MAX_FILE_SIZE_MB}MB.`);
      return;
    }

    const formData = new FormData();
    formData.append("title", noteForm.title);
    formData.append("content", noteForm.content);
    formData.append("color", noteForm.color);
    if (noteForm.attachment) {
      formData.append("attachment", noteForm.attachment);
    }

    setSubmitting(true);
    setSubmitError("");

    try {
      const res = await fetch(`${API_BASE}/api/notes`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({}));
        const error = new Error(errorBody.error || "Failed to create note.");
        if (errorBody.retryAfterSeconds) {
          error.retryAfterSeconds = errorBody.retryAfterSeconds;
        }
        throw error;
      }

      setNoteForm({
        title: "",
        content: "",
        color: COLOR_PALETTE[0],
        attachment: null,
      });
      // Reset the file input manually
      const fileInput = document.getElementById("note-attachment");
      if (fileInput) {
        fileInput.value = "";
      }
      await refreshNotes();
    } catch (error) {
      console.error(error);
      if (error.retryAfterSeconds) {
        setSubmitError(
          `${error.message} (Try again in about ${formatDuration(error.retryAfterSeconds)}.)`
        );
      } else {
        setSubmitError(error.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/api/notes/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error("Failed to delete note.");
      }
      setNotes((current) => current.filter((note) => note.id !== id));
    } catch (error) {
      console.error(error);
      setFetchError("We could not delete that note. Please try again.");
    }
  };

  const noteCount = notes.length;

  const sortedNotes = useMemo(
    () =>
      notes
        .map((note) => {
          const expiresAt = Number(note.expires_at ?? note.expiresAt ?? 0);
          return {
            ...note,
            expiresAt,
            remainingSeconds: Math.max(
              0,
              Math.floor(((expiresAt ?? now) - now) / 1000)
            ),
          };
        })
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0)),
    [notes, now]
  );

  return (
    <div className="app">
      <header className="app__header">
        <div>
          <h1>Public Sticky Notes</h1>
          <p>
            Anything you post is visible to everyone and vanishes in 10 minutes. The wall
            has a shared capacity of {MAX_TOTAL_STORAGE_MB}MB—when it is full, new notes
            must wait until older ones expire.
          </p>
        </div>
        <div className="header__meta">
          <span>{noteCount} active note{noteCount === 1 ? "" : "s"}</span>
        </div>
      </header>

      <main className="layout">
        <section className="note-form__wrapper">
          <form className="note-form" onSubmit={handleSubmit}>
            <h2>Leave a note</h2>
            <p className="hint">
              Notes auto-delete after 10 minutes. Board capacity: {MAX_TOTAL_STORAGE_MB}MB shared
              across all active notes.
            </p>
            <div className="form-row">
              <label htmlFor="note-title">Title</label>
              <input
                id="note-title"
                name="title"
                maxLength={120}
                value={noteForm.title}
                onChange={(event) =>
                  setNoteForm((current) => ({ ...current, title: event.target.value }))
                }
                placeholder="Optional title"
              />
            </div>

            <div className="form-row">
              <label htmlFor="note-content">
                Message
                <span className="char-count">
                  {noteForm.content.trim().length}/{MAX_NOTE_LENGTH}
                </span>
              </label>
              <textarea
                id="note-content"
                name="content"
                rows={4}
                maxLength={1200}
                value={noteForm.content}
                onChange={(event) =>
                  setNoteForm((current) => ({ ...current, content: event.target.value }))
                }
                placeholder="Share something... (auto deletes in 10 minutes)"
              />
            </div>

            <div className="form-row">
              <label>Color</label>
              <div className="color-options">
                {COLOR_PALETTE.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`color-swatch${
                      noteForm.color === color ? " color-swatch--selected" : ""
                    }`}
                    style={{ backgroundColor: color }}
                    onClick={() =>
                      setNoteForm((current) => ({ ...current, color }))
                    }
                    aria-label={`Select ${color} background`}
                  />
                ))}
              </div>
            </div>

            <div className="form-row">
              <label htmlFor="note-attachment">
                Attachment <span className="hint">(optional, up to {MAX_FILE_SIZE_MB}MB)</span>
              </label>
              <input
                id="note-attachment"
                name="attachment"
                type="file"
                accept=".png,.jpg,.jpeg,.gif,.webp,.mp3,.wav,.aac,.mp4,.pdf,.txt"
                onChange={(event) =>
                  setNoteForm((current) => ({
                    ...current,
                    attachment: event.target.files?.[0] ?? null,
                  }))
                }
              />
              {noteForm.attachment && (
                <span className="hint">
                  Selected: {noteForm.attachment.name} (
                  {(noteForm.attachment.size / (1024 * 1024)).toFixed(2)}MB)
                </span>
              )}
            </div>

            {submitError && <p className="form-error">{submitError}</p>}

            <button
              className="primary-btn"
              type="submit"
              disabled={submitting}
            >
              {submitting ? "Saving…" : "Post note"}
            </button>
          </form>
        </section>

        <section className="notes">
          <h2>Latest activity</h2>
          {loading && <p>Loading notes…</p>}
          {fetchError && <p className="form-error">{fetchError}</p>}
          {!loading && sortedNotes.length === 0 && (
            <p className="empty-state">
              No active notes. Be the first to drop something interesting!
            </p>
          )}
          <div className="notes-grid">
            {sortedNotes.map((note, index) => (
              <article
                key={note.id}
                className="note-card"
                style={{
                  "--note-color": note.color || COLOR_PALETTE[0],
                  "--card-index": index,
                }}
              >
                <header>
                  <h3>{note.title || "Untitled"}</h3>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => handleDelete(note.id)}
                    title="Delete note"
                  >
                    ✕
                  </button>
                </header>
                <p className="note-content">
                  {note.content || <span className="muted">No text provided.</span>}
                </p>
                {note.fileUrl && (
                  <div className="attachment">
                    {note.file_mime_type?.startsWith("image/") ? (
                      <img
                        src={note.fileUrl}
                        alt={note.file_original_name || "Attachment"}
                        loading="lazy"
                      />
                    ) : (
                      <a href={note.fileUrl} target="_blank" rel="noreferrer">
                        Download {note.file_original_name || "attachment"}
                      </a>
                    )}
                  </div>
                )}
                <footer>
                  <span>Expires in {formatDuration(note.remainingSeconds)}</span>
                  {note.file_size && (
                    <span>
                      {(note.file_size / (1024 * 1024)).toFixed(2)}MB · {note.file_mime_type}
                    </span>
                  )}
                </footer>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

function formatDuration(seconds) {
  const safeSeconds = Math.max(0, seconds);
  const minutes = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${minutes}m ${secs.toString().padStart(2, "0")}s`;
}

export default App;
