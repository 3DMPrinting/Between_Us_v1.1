# Between Us — Supabase edition

A private shared drawing space with live synchronization and persistent notes/canvas data stored in Supabase.

## What changed in this version

- Replaced local `data/shared-space.json` storage with Supabase Postgres.
- Canvas strokes and typed/handwritten notes are saved in Supabase.
- Render can restart or redeploy without erasing saved drawings and notes.
- Socket.IO still handles live drawing and presence.
- The Supabase service-role key is used only by `server.js`; it is never sent to the browser.
- The server now requires `ROOM_PASSWORD`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` to start.

## 1. Create a Supabase project

1. Go to https://supabase.com/dashboard and create a project.
2. Choose a project name and database password. Save the database password somewhere safe.
3. Wait for the project to finish provisioning.

## 2. Create the database tables

1. Open your Supabase project.
2. Select **SQL Editor** in the left sidebar.
3. Choose **New query**.
4. Open `supabase/schema.sql` from this project, copy all of its contents, and paste them into the SQL Editor.
5. Click **Run**.

This creates the `canvas_strokes` and `notes` tables. Row Level Security is enabled, and no public access policies are created. Your Node server accesses the tables with its server-only service-role key.

## 3. Get the Supabase API credentials

In Supabase, open **Project Settings → API** (the exact navigation may vary slightly).

Copy:
- **Project URL**
- **Service role key** (sometimes shown under the legacy API keys section as `service_role`)

The service-role key is highly privileged. Do not put it in `public/app.js`, `index.html`, GitHub, or any other browser-accessible file. Only add it as a secret environment variable on Render or your local machine.

## 4. Configure Render

In the Render Dashboard, open your Between Us web service and go to **Environment**. Add these variables:

| Key | Value |
|---|---|
| `ROOM_PASSWORD` | Your private room code |
| `SUPABASE_URL` | Your Supabase Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Your Supabase service-role key |

Save the changes and deploy the latest GitHub commit containing this version.

Do not commit actual credentials. `.env.example` is only a template.

## 5. Run locally (Windows PowerShell)

From the project folder:

```powershell
npm install
$env:ROOM_PASSWORD="your-private-room-code"
$env:SUPABASE_URL="https://YOUR-PROJECT-REF.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY="your-service-role-secret"
npm start
```

Then open http://localhost:3000.

## Notes and limitations

- Both people use the same room code. Anyone who learns it can join, so keep it private.
- Anyone who joins can currently clear the shared canvas or delete notes.
- Handwritten notes are stored as PNG data URLs in the database. This is simple for a small private project, but using Supabase Storage for images would be more efficient if you accumulate many large handwritten notes.
- The canvas retains the latest 20,000 strokes to keep loading manageable.
- This version stores data in Supabase, not in the GitHub repository.
- If your previous version had data in `data/shared-space.json`, that old data is not automatically imported. Keep a backup before replacing the old deployment.
