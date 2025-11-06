# Public Sticky Notes

A lightweight, public wall for sharing quick thoughts or files. Every note is visible to anyone with the link and self-destructs after **10 minutes**. No accounts, no history, no fuss.

## Features

- Text notes (up to **1,000 characters**) with optional titles and color-coding
- Single attachment per note: images, MP3/WAV/AAC audio, MP4 video, PDFs, or plain text files (max **10 MB**)
- Automatic cleanup removes notes and uploads 10 minutes after creation
- Global capacity cap of **100 MB** across all active notes to avoid runaway storage
- Realtime-ish UI refreshes automatically every 15 seconds with countdown timers
- SQLite storage with periodic pruning plus disk-backed uploads folder
- Ships as a single Express server that also serves the built React frontend

## Tech Stack

- **Backend:** Node.js, Express, Multer, better-sqlite3
- **Frontend:** React 19 + Vite
- **Build:** Vite bundles the client; the server serves `client/dist`

## Local Development

```bash
# Install dependencies (root + client)
npm install

# Run backend + frontend together (3000 + 5173)
npm run dev

# Backend only
npm run server

# Client only
npm run client
```

To simulate production locally:

```bash
npm run build   # builds the React app into client/dist
npm start       # serves the API and static client on the same port (3000)
```

## Deployment (Railway)

1. Push this repository to your Git provider.
2. Create a new **Node.js** service in Railway and connect the repo.
3. Ensure the default build command (`npm install`) runs. The root `postinstall` script automatically installs client dependencies and runs `npm --prefix client run build`.
4. The default start command (`npm start`) launches the Express server that also serves the built frontend.
5. Optionally set `NPM_CONFIG_PRODUCTION=false` in Railway if you run into missing dev dependencies during build (Vite needs them).

The service exposes uploads through `/uploads/*`. Railway’s ephemeral filesystem means uploads disappear whenever the container restarts—perfect for this app’s temporary nature.

## Project Structure

```
public-sticky-notes/
├── client/              # Vite + React frontend
├── server/index.js      # Express API + static file server
├── data/                # SQLite database file (runtime)
├── uploads/             # Temporary attachment storage (runtime)
└── README.md
```

## Configuration

The server accepts a few environment variables for filesystem configuration (all optional):

- `PORT` — listening port (default `3000`)
- `NOTES_DATA_DIR` — directory that stores the SQLite database file (default `server/../data`)
- `NOTES_UPLOADS_DIR` — directory used for uploaded attachments (default `server/../uploads`)
- `NOTES_DB_FILE` — explicit path for the SQLite file; defaults to `<NOTES_DATA_DIR>/notes.db`

Both `NOTES_DATA_DIR` and `NOTES_UPLOADS_DIR` are created automatically at runtime when missing.

## Docker

Build the container image:

```bash
docker build -t public-sticky-notes .
```

Run it with optional bind mounts for persistence/custom paths:

```bash
docker run -p 3000:3000 \
  -v $(pwd)/data:/data \
  -v $(pwd)/uploads:/uploads \
  -e NOTES_DB_FILE=/data/notes.db \
  public-sticky-notes
```

If you omit the mounts or environment variables, the image falls back to the defaults baked into the Dockerfile (`/data`, `/uploads`, `/data/notes.db`).

## Notes & Limits

- Notes without text must include either a title or an attachment.
- Text is trimmed and capped at 1,000 characters; titles at 120 characters.
- The wall enforces a shared 100 MB limit (text + attachments). When full, new posts are rejected until existing notes expire.
- Unsupported file types or oversize uploads return a 400-level error.
- Background cleanup runs every minute and also triggers on each `/api/notes` request.

## Future Ideas

- Add WebSocket updates for near realtime updates
- Thumbnail generation for video/PDF uploads
- Optional rate limiting or captcha to curb spam

Enjoy!
