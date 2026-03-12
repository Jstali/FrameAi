import { useState, useRef, useCallback } from "react";

// ── All API calls go to our own Express backend (no CORS issues) ──
const API = "";  // same origin via CRA proxy → http://localhost:3001

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ════════════════════════════════════════════════════════════════
// Step 1 — Ask backend to craft prompt via Mistral Pixtral
// ════════════════════════════════════════════════════════════════
async function craftPrompt(imageFiles, userPrompt, style) {
  const form = new FormData();
  form.append("prompt", userPrompt);
  form.append("style", style);
  imageFiles.forEach((f) => form.append("images", f));

  const res = await fetch(`${API}/api/craft-prompt`, { method: "POST", body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Prompt crafting failed");
  return data; // { prompt, title }
}

// ════════════════════════════════════════════════════════════════
// Step 2 — Submit video generation task to RunwayML via backend
// ════════════════════════════════════════════════════════════════
async function submitVideo(promptText, imageFile, duration, ratio) {
  let imageDataURI = null;
  if (imageFile) {
    imageDataURI = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.onerror = () => rej(new Error("File read failed"));
      r.readAsDataURL(imageFile);
    });
  }

  const res = await fetch(`${API}/api/generate-video`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ promptText, imageDataURI, duration, ratio }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Video submission failed");
  return data.taskId;
}

// ════════════════════════════════════════════════════════════════
// Step 3 — Poll task status via backend
// ════════════════════════════════════════════════════════════════
async function pollTask(taskId, onProgress) {
  for (let i = 0; i < 120; i++) {
    await sleep(3000);
    const res = await fetch(`${API}/api/task-status/${taskId}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Polling error");

    if (data.status === "SUCCEEDED") {
      if (!data.videoUrl) throw new Error("Task succeeded but no video URL returned.");
      return data.videoUrl;
    }
    if (data.status === "FAILED") {
      throw new Error(data.failure || "RunwayML task failed.");
    }
    onProgress(data.status, data.progress, i);
  }
  throw new Error("Video generation timed out after 4 minutes.");
}

// ── UI Components ─────────────────────────────────────────────────
const ImageThumb = ({ url, index, onRemove, isMain }) => (
  <div style={{ position: "relative" }}>
    <img src={url} alt="" style={{
      width: isMain ? 96 : 72, height: isMain ? 96 : 72,
      objectFit: "cover", borderRadius: 8,
      border: isMain ? "2px solid #111" : "1px solid #e0e0e0",
      display: "block",
    }} />
    {isMain && (
      <span style={{
        position: "absolute", bottom: -9, left: "50%", transform: "translateX(-50%)",
        background: "#111", color: "#fff", fontSize: 9,
        padding: "2px 7px", borderRadius: 10, whiteSpace: "nowrap",
        fontFamily: "monospace", letterSpacing: "0.3px",
      }}>MAIN</span>
    )}
    <button onClick={() => onRemove(index)} style={{
      position: "absolute", top: -6, right: -6,
      width: 18, height: 18, borderRadius: "50%",
      background: "#111", color: "#fff", border: "none",
      cursor: "pointer", fontSize: 11,
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>×</button>
  </div>
);

const StepDot = ({ n, label, currentPhase }) => {
  const order = { crafting: 0, submitting: 1, polling: 2 };
  const cur = order[currentPhase] ?? 0;
  const done = n - 1 < cur;
  const active = n - 1 === cur;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <div style={{
        width: 24, height: 24, borderRadius: "50%",
        background: done ? "#22c55e" : active ? "#111" : "#e8e8e8",
        color: done || active ? "#fff" : "#aaa",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 11, fontWeight: 600, transition: "all 0.3s",
      }}>{done ? "✓" : n}</div>
      <span style={{ fontSize: 12, color: active ? "#111" : "#aaa", fontWeight: active ? 500 : 400 }}>{label}</span>
    </div>
  );
};

// ── Main App ──────────────────────────────────────────────────────
export default function App() {
  const [images, setImages]       = useState([]);
  const [imageURLs, setImageURLs] = useState([]);
  const [prompt, setPrompt]       = useState("");
  const [style, setStyle]         = useState("cinematic");
  const [duration, setDuration]   = useState("5");
  const [ratio, setRatio]         = useState("1280:720");

  const [phase, setPhase]         = useState("idle"); // idle|crafting|submitting|polling|done|error
  const [statusMsg, setStatusMsg] = useState("");
  const [progress, setProgress]   = useState(null);
  const [aiPrompt, setAiPrompt]   = useState("");
  const [videoTitle, setVideoTitle] = useState("");
  const [videoUrl, setVideoUrl]   = useState(null);
  const [error, setError]         = useState(null);
  const [dragOver, setDragOver]   = useState(false);

  const fileRef = useRef();

  const addFiles = useCallback((files) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"));
    setImages((p) => [...p, ...imgs].slice(0, 4));
    setImageURLs((p) => [...p, ...imgs.map((f) => URL.createObjectURL(f))].slice(0, 4));
  }, []);

  const removeImage = (idx) => {
    setImages((p) => p.filter((_, i) => i !== idx));
    setImageURLs((p) => p.filter((_, i) => i !== idx));
  };

  const generate = async () => {
    if (!prompt.trim() && images.length === 0) {
      setError("Please upload at least one image or enter a prompt.");
      return;
    }
    setError(null); setVideoUrl(null); setAiPrompt(""); setVideoTitle("");

    try {
      // ── Phase 1: Craft prompt
      setPhase("crafting");
      setStatusMsg("Mistral is analysing your images...");
      setProgress(null);
      const { prompt: crafted, title } = await craftPrompt(images, prompt, style);
      setAiPrompt(crafted);
      setVideoTitle(title || "Your Video");

      // ── Phase 2: Submit to RunwayML
      setPhase("submitting");
      setStatusMsg("Submitting to RunwayML Gen-4 Turbo...");
      const taskId = await submitVideo(crafted, images[0] || null, duration, ratio);

      // ── Phase 3: Poll
      setPhase("polling");
      setStatusMsg("RunwayML is rendering your video...");
      const url = await pollTask(taskId, (status, prog, tick) => {
        setProgress(prog);
        const dots = ".".repeat((tick % 3) + 1);
        setStatusMsg(`Rendering${dots} (${status.toLowerCase()})`);
      });

      setVideoUrl(url);
      setPhase("done");
    } catch (err) {
      setError(err.message || "Something went wrong.");
      setPhase("error");
    }
  };

  const reset = () => {
    setPhase("idle"); setImages([]); setImageURLs([]);
    setPrompt(""); setError(null); setVideoUrl(null);
    setAiPrompt(""); setVideoTitle(""); setProgress(null); setStatusMsg("");
  };

  const isGenerating = ["crafting", "submitting", "polling"].includes(phase);

  return (
    <div style={{ minHeight: "100vh", background: "#f9f9f8", fontFamily: "'DM Sans', 'Segoe UI', sans-serif", color: "#111" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500;9..40,600&family=Lora:ital,wght@0,400;0,600;1,400&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes fadeUp { from { opacity:0; transform:translateY(10px); } to { opacity:1; transform:translateY(0); } }
        @keyframes shimmer { 0%,100%{opacity:.4} 50%{opacity:1} }
        .fu { animation: fadeUp .35s ease both; }
        textarea:focus, select:focus { outline: none; }
        button { font-family: inherit; }
      `}</style>

      {/* Header */}
      <header style={{
        background: "#fff", borderBottom: "1px solid #e8e8e4",
        height: 58, padding: "0 32px",
        display: "flex", alignItems: "center", justifyContent: "space-between",
        position: "sticky", top: 0, zIndex: 100,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 28, height: 28, background: "#111", borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <span style={{ color: "#fff", fontSize: 13 }}>▶</span>
          </div>
          <span style={{ fontWeight: 600, fontSize: 15, letterSpacing: "-0.3px" }}>FrameAI</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#22c55e", display: "inline-block" }} />
          <span style={{ fontSize: 11, color: "#aaa", fontFamily: "monospace" }}>Mistral · RunwayML Gen-4</span>
        </div>
      </header>

      <main style={{ maxWidth: 680, margin: "0 auto", padding: "44px 24px 80px" }}>

        {/* ── FORM ── */}
        {(phase === "idle" || phase === "error") && (
          <div className="fu">
            <div style={{ marginBottom: 38 }}>
              <h1 style={{ fontSize: 30, fontWeight: 600, letterSpacing: "-0.7px", margin: "0 0 10px", lineHeight: 1.25, fontFamily: "'Lora', Georgia, serif" }}>
                Image → AI Video
              </h1>
              <p style={{ fontSize: 14, color: "#777", lineHeight: 1.65 }}>
                Upload images & describe your vision. Mistral crafts the perfect prompt,<br />
                RunwayML Gen-4 renders the actual video.
              </p>
            </div>

            {/* Upload */}
            <section style={{ marginBottom: 20 }}>
              <label style={{ fontSize: 11, fontWeight: 500, color: "#999", display: "block", marginBottom: 9, fontFamily: "monospace", letterSpacing: "0.6px" }}>
                REFERENCE IMAGES <span style={{ color: "#ccc" }}>(up to 4 · first = video start frame)</span>
              </label>
              <div
                onClick={() => fileRef.current.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
                style={{
                  border: `2px dashed ${dragOver ? "#111" : "#ddd"}`,
                  borderRadius: 12, padding: 26, textAlign: "center",
                  cursor: "pointer", background: dragOver ? "#f5f5f3" : "#fff",
                  transition: "all .18s",
                  marginBottom: imageURLs.length ? 14 : 0,
                }}
              >
                <div style={{ fontSize: 26, marginBottom: 7 }}>🖼️</div>
                <p style={{ fontSize: 14, color: "#555" }}>
                  Drag & drop or <span style={{ textDecoration: "underline", color: "#111", fontWeight: 500 }}>browse</span>
                </p>
                <p style={{ fontSize: 12, color: "#bbb", marginTop: 4 }}>JPG · PNG · WebP</p>
              </div>
              <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => addFiles(e.target.files)} />
              {imageURLs.length > 0 && (
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", paddingTop: 4 }}>
                  {imageURLs.map((url, i) => <ImageThumb key={i} url={url} index={i} onRemove={removeImage} isMain={i === 0} />)}
                </div>
              )}
            </section>

            {/* Prompt */}
            <section style={{ marginBottom: 18 }}>
              <label style={{ fontSize: 11, fontWeight: 500, color: "#999", display: "block", marginBottom: 9, fontFamily: "monospace", letterSpacing: "0.6px" }}>
                VIDEO CONCEPT
              </label>
              <textarea
                value={prompt} onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe the mood, action, story, or style you want..."
                rows={3}
                style={{
                  width: "100%", border: "1px solid #e0e0e0", borderRadius: 10,
                  padding: "12px 15px", fontSize: 14, lineHeight: 1.6,
                  fontFamily: "inherit", resize: "vertical",
                  background: "#fff", color: "#111", transition: "border-color .18s",
                }}
                onFocus={(e) => (e.target.style.borderColor = "#111")}
                onBlur={(e) => (e.target.style.borderColor = "#e0e0e0")}
              />
            </section>

            {/* Options */}
            <section style={{ display: "flex", gap: 12, marginBottom: 26, flexWrap: "wrap" }}>
              {[
                { label: "STYLE", value: style, set: setStyle, opts: [["cinematic","Cinematic"],["documentary","Documentary"],["commercial","Commercial"],["music-video","Music Video"],["social-media","Social Media"],["nature","Nature"]] },
                { label: "DURATION", value: duration, set: setDuration, opts: [["5","5 seconds"],["10","10 seconds"]] },
                { label: "RATIO", value: ratio, set: setRatio, opts: [["1280:720","16:9 Landscape"],["720:1280","9:16 Portrait"],["1104:832","4:3 Standard"],["832:1104","3:4 Portrait"]] },
              ].map(({ label, value, set, opts }) => (
                <div key={label} style={{ flex: 1, minWidth: 120 }}>
                  <label style={{ fontSize: 11, fontWeight: 500, color: "#999", display: "block", marginBottom: 7, fontFamily: "monospace", letterSpacing: "0.6px" }}>{label}</label>
                  <select value={value} onChange={(e) => set(e.target.value)} style={{
                    width: "100%", border: "1px solid #e0e0e0", borderRadius: 8,
                    padding: "9px 12px", fontSize: 13, fontFamily: "inherit",
                    background: "#fff", color: "#111", cursor: "pointer",
                  }}>
                    {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              ))}
            </section>

            {error && (
              <div style={{ background: "#fff5f5", border: "1px solid #f5c6c6", borderRadius: 8, padding: "11px 15px", marginBottom: 18, fontSize: 13, color: "#c00", lineHeight: 1.5 }}>
                ⚠️ {error}
              </div>
            )}

            <button onClick={generate} style={{
              width: "100%", padding: 14, background: "#111",
              color: "#fff", border: "none", borderRadius: 10,
              fontSize: 15, fontWeight: 600, cursor: "pointer",
              transition: "background .18s",
            }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "#333")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "#111")}
            >
              ▶ &nbsp;Generate Video
            </button>
            <p style={{ textAlign: "center", fontSize: 12, color: "#bbb", marginTop: 10, fontFamily: "monospace" }}>
              ~1–3 min · Powered by Mistral Pixtral + RunwayML Gen-4 Turbo
            </p>
          </div>
        )}

        {/* ── GENERATING ── */}
        {isGenerating && (
          <div className="fu" style={{ textAlign: "center", padding: "60px 20px" }}>
            <div style={{ position: "relative", display: "inline-block", marginBottom: 32 }}>
              <div style={{
                width: 72, height: 72, borderRadius: "50%",
                border: "3px solid #e8e8e8", borderTopColor: "#111",
                animation: "spin 1s linear infinite",
              }} />
              <span style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", fontSize: 22 }}>
                {phase === "crafting" ? "🧠" : phase === "submitting" ? "📤" : "🎬"}
              </span>
            </div>

            <div style={{ display: "flex", justifyContent: "center", gap: 10, marginBottom: 28, alignItems: "center" }}>
              <StepDot n={1} label="AI Prompt" currentPhase={phase} />
              <span style={{ color: "#ddd" }}>→</span>
              <StepDot n={2} label="Submit" currentPhase={phase} />
              <span style={{ color: "#ddd" }}>→</span>
              <StepDot n={3} label="Render" currentPhase={phase} />
            </div>

            <h2 style={{ fontSize: 18, fontWeight: 600, margin: "0 0 8px", letterSpacing: "-0.3px" }}>{statusMsg}</h2>

            {aiPrompt && (
              <div style={{
                background: "#fff", border: "1px solid #e8e8e4", borderRadius: 10,
                padding: "14px 18px", margin: "16px auto 20px", textAlign: "left", maxWidth: 480,
              }}>
                <div style={{ fontSize: 10, fontFamily: "monospace", color: "#bbb", marginBottom: 6, letterSpacing: "0.5px" }}>AI-CRAFTED PROMPT</div>
                <p style={{ fontSize: 13, color: "#555", lineHeight: 1.6, fontStyle: "italic" }}>"{aiPrompt}"</p>
              </div>
            )}

            <div style={{ maxWidth: 320, margin: "0 auto" }}>
              <div style={{ width: "100%", height: 4, background: "#e8e8e8", borderRadius: 2, overflow: "hidden" }}>
                <div style={{
                  height: "100%", borderRadius: 2,
                  background: "linear-gradient(90deg,#111,#555)",
                  width: progress != null ? `${Math.round(progress * 100)}%` : "35%",
                  transition: "width 0.5s ease",
                  animation: progress == null ? "shimmer 1.4s ease infinite" : "none",
                }} />
              </div>
              {progress != null && (
                <p style={{ margin: "6px 0 0", fontSize: 12, color: "#aaa", fontFamily: "monospace" }}>
                  {Math.round(progress * 100)}% complete
                </p>
              )}
            </div>
            <p style={{ marginTop: 20, fontSize: 12, color: "#bbb", fontFamily: "monospace" }}>
              This takes 1–3 minutes · Don't close this tab
            </p>
          </div>
        )}

        {/* ── DONE ── */}
        {phase === "done" && videoUrl && (
          <div className="fu">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
              <div>
                <div style={{ fontSize: 11, fontFamily: "monospace", color: "#aaa", marginBottom: 4, letterSpacing: "0.5px" }}>VIDEO READY</div>
                <h2 style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.4px", fontFamily: "'Lora', Georgia, serif" }}>{videoTitle}</h2>
              </div>
              <span style={{ fontSize: 26 }}>🎉</span>
            </div>

            <div style={{ borderRadius: 14, overflow: "hidden", background: "#000", marginBottom: 16, boxShadow: "0 8px 40px rgba(0,0,0,0.15)" }}>
              <video src={videoUrl} controls autoPlay loop playsInline style={{ width: "100%", display: "block", maxHeight: 420 }} />
            </div>

            {aiPrompt && (
              <div style={{ background: "#fff", border: "1px solid #e8e8e4", borderLeft: "3px solid #111", borderRadius: "0 10px 10px 0", padding: "12px 16px", marginBottom: 20 }}>
                <div style={{ fontSize: 10, fontFamily: "monospace", color: "#bbb", marginBottom: 5, letterSpacing: "0.5px" }}>MISTRAL PROMPT USED</div>
                <p style={{ fontSize: 13, color: "#555", lineHeight: 1.6, fontStyle: "italic" }}>"{aiPrompt}"</p>
              </div>
            )}

            <div style={{ display: "flex", gap: 10 }}>
              <a href={videoUrl} download="frameai-video.mp4" target="_blank" rel="noreferrer" style={{
                flex: 1, padding: 12, background: "#111", color: "#fff",
                borderRadius: 9, fontSize: 14, fontWeight: 600,
                textDecoration: "none", textAlign: "center",
                display: "flex", alignItems: "center", justifyContent: "center", gap: 7,
              }}>⬇ Download MP4</a>
              <button onClick={reset} style={{
                flex: 1, padding: 12, background: "#fff", color: "#111",
                border: "1px solid #e0e0e0", borderRadius: 9,
                fontSize: 14, fontWeight: 500, cursor: "pointer",
              }}>← Generate Another</button>
            </div>
          </div>
        )}

      </main>
    </div>
  );
}
