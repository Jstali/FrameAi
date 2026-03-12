# FrameAI — Image to Video Generator

Full-stack app: **Mistral Pixtral** crafts the prompt → **RunwayML Gen-4 Turbo** generates the video.

## Project Structure

```
frameai/
├── backend/        ← Express server (API keys live here)
│   ├── server.js
│   └── package.json
└── frontend/       ← React app
    ├── src/
    │   ├── App.js
    │   └── index.js
    ├── public/
    │   └── index.html
    └── package.json
```

## Setup & Run

### 1. Start the backend

```bash
cd backend
npm install
npm start
# ✅ Running on http://localhost:3001
```

### 2. Start the frontend (new terminal)

```bash
cd frontend
npm install
npm start
# ✅ Running on http://localhost:3000
```

Open **http://localhost:3000** in your browser.

## How it works

1. User uploads images + enters a prompt
2. **Backend `/api/craft-prompt`** → calls Mistral Pixtral to analyse images and craft an optimised video prompt
3. **Backend `/api/generate-video`** → submits to RunwayML Gen-4 Turbo, returns taskId
4. **Frontend polls `/api/task-status/:id`** every 3s until video is ready
5. Video plays directly in the browser with download option

## API Keys

Keys are stored **only in `backend/server.js`** — never sent to the frontend.

- `MISTRAL_API_KEY` — Mistral Pixtral vision model
- `RUNWAY_API_KEY` — RunwayML Gen-4 Turbo video generation

> ⚠️ Regenerate both keys before deploying publicly.

## Deployment

To deploy, host the backend on **Railway / Render / Fly.io** and the frontend on **Vercel / Netlify**.
Update the `API` constant in `frontend/src/App.js` to your backend URL.
