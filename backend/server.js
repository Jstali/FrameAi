import express from "express";
import cors from "cors";
import multer from "multer";
import fetch from "node-fetch";

const app = express();
const PORT = process.env.PORT || 3001;

// ── API Keys (server-side only — never exposed to frontend) ──────
const MISTRAL_API_KEY = "ljtMdg5xknYZON24Zp0ZPKPpcmFrhfZo";
const RUNWAY_API_KEY  = "key_009b72b676bad70168d86b925866e95ca90646bec42ab6c6c71648eade06a7294b679861657ecc582791289edae3195f25d50db121d194ef957910ff2fcbd5a6";
const RUNWAY_BASE     = "https://api.dev.runwayml.com/v1";
const RUNWAY_VERSION  = "2024-11-06";
const MISTRAL_URL     = "https://api.mistral.ai/v1/chat/completions";

// ── Middleware ───────────────────────────────────────────────────
app.use(cors({ origin: "*" }));
app.use(express.json({ limit: "50mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB per file
});

// ── Helper: image buffer → base64 data URI ───────────────────────
const toDataURI = (buffer, mimetype) =>
  `data:${mimetype};base64,${buffer.toString("base64")}`;

// ════════════════════════════════════════════════════════════════
// POST /api/craft-prompt
// Accepts: multipart form (images[] + prompt + style)
// Returns: { prompt, title }
// ════════════════════════════════════════════════════════════════
app.post("/api/craft-prompt", upload.array("images", 4), async (req, res) => {
  try {
    const { prompt = "", style = "cinematic" } = req.body;
    const files = req.files || [];

    // Build Mistral message content
    const contentParts = [];

    // Attach images
    for (const file of files) {
      contentParts.push({
        type: "image_url",
        image_url: {
          url: toDataURI(file.buffer, file.mimetype),
        },
      });
    }

    contentParts.push({
      type: "text",
      text: `User concept: "${prompt || "Create a compelling video from these images"}"
Style: ${style}

Analyse the images and concept. Write ONE highly optimised RunwayML Gen-4 video generation prompt.

Rules:
- Maximum 500 characters
- Be extremely visual and cinematic  
- Describe motion, camera movement, lighting, mood, atmosphere
- Only describe what can be SEEN and ANIMATED
- Do NOT say "video", "generate", "create"

Also produce a short title (max 6 words).

Return ONLY valid raw JSON, no backticks:
{"prompt":"...","title":"..."}`,
    });

    const mistralRes = await fetch(MISTRAL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${MISTRAL_API_KEY}`,
      },
      body: JSON.stringify({
        model: "pixtral-12b-2409",
        max_tokens: 400,
        messages: [{ role: "user", content: contentParts }],
      }),
    });

    if (!mistralRes.ok) {
      const err = await mistralRes.json().catch(() => ({}));
      return res.status(mistralRes.status).json({ error: err.message || "Mistral API error" });
    }

    const mistralData = await mistralRes.json();
    const raw = mistralData.choices?.[0]?.message?.content || "";
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return res.status(500).json({ error: "Could not parse Mistral response" });

    const parsed = JSON.parse(match[0]);
    return res.json(parsed);
  } catch (err) {
    console.error("craft-prompt error:", err);
    return res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// ════════════════════════════════════════════════════════════════
// POST /api/generate-video
// Body: { promptText, imageDataURI, duration, ratio }
// Returns: { taskId }
// ════════════════════════════════════════════════════════════════
app.post("/api/generate-video", async (req, res) => {
  try {
    const { promptText, imageDataURI, duration = 5, ratio = "1280:720" } = req.body;

    if (!promptText) return res.status(400).json({ error: "promptText is required" });

    const body = {
      model: "gen4_turbo",
      promptText,
      ratio,
      duration: Number(duration),
    };
    if (imageDataURI) body.promptImage = imageDataURI;

    const runwayRes = await fetch(`${RUNWAY_BASE}/image_to_video`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${RUNWAY_API_KEY}`,
        "X-Runway-Version": RUNWAY_VERSION,
      },
      body: JSON.stringify(body),
    });

    if (!runwayRes.ok) {
      const err = await runwayRes.json().catch(() => ({}));
      return res.status(runwayRes.status).json({ error: err.error?.message || err.message || "RunwayML submit failed" });
    }

    const data = await runwayRes.json();
    return res.json({ taskId: data.id });
  } catch (err) {
    console.error("generate-video error:", err);
    return res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// ════════════════════════════════════════════════════════════════
// GET /api/task-status/:taskId
// Returns: { status, progress, videoUrl }
// ════════════════════════════════════════════════════════════════
app.get("/api/task-status/:taskId", async (req, res) => {
  try {
    const { taskId } = req.params;

    const runwayRes = await fetch(`${RUNWAY_BASE}/tasks/${taskId}`, {
      headers: {
        Authorization: `Bearer ${RUNWAY_API_KEY}`,
        "X-Runway-Version": RUNWAY_VERSION,
      },
    });

    if (!runwayRes.ok) {
      const err = await runwayRes.json().catch(() => ({}));
      return res.status(runwayRes.status).json({ error: err.message || "Polling failed" });
    }

    const data = await runwayRes.json();
    return res.json({
      status: data.status,
      progress: data.progress ?? null,
      videoUrl: data.output?.[0] ?? null,
      failure: data.failure ?? data.failureCode ?? null,
    });
  } catch (err) {
    console.error("task-status error:", err);
    return res.status(500).json({ error: err.message });
  }
});

// ── Health check ─────────────────────────────────────────────────
app.get("/health", (_, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`\n✅ FrameAI backend running on http://localhost:${PORT}\n`);
});
