const http = require("http");
const https = require("https");

const CANVA_BRAND_KIT = "kAHDmJnisvA";
let CANVA_TOKEN = process.env.CANVA_TOKEN || "";

const TYPE_PROMPTS = {
  news: (b) => `Luxury watch news Instagram post dark black background. Bold white headline "${b.headline}". Gold subheadline "${b.subheadline}". ${b.price ? "Price " + b.price + " large gold text." : ""} "@timecollectorcol" white bottom. TC yellow square logo watermark bottom right. Editorial luxury magazine style.`,
  celebrity: (b) => `Celebrity wrist check Instagram post dark background. "CELEBRITY WRIST CHECK" bold header. "${b.headline}" large white. Watch "${b.model || b.subheadline}" gold. ${b.price ? "Retail " + b.price + " gold." : ""} "@timecollectorcol" bottom. TC yellow logo corner.`,
  history: (b) => `Watch history editorial Instagram post dark moody background. "${b.headline}" large serif font. "${b.subheadline}" gold italics. "@timecollectorcol" bottom. TC yellow logo.`,
  meme: (b) => `Watch collector meme Instagram post dark background yellow accents. "${b.headline}" bold large. Humorous collector style. "@timecollectorcol" bottom. TC yellow logo corner.`,
  value: (b) => `Watch investment value Instagram post dark background. "${b.headline}" bold. "${b.subheadline}" gold. ${b.price ? "Price " + b.price + " large gold." : ""} "@timecollectorcol" bottom. TC yellow logo.`,
  reel: (b) => `Instagram Reel cover dark background. "${b.headline}" bold large white. Play button. Yellow TC accent. "@timecollectorcol" bottom.`,
  story: (b) => `Instagram Story dark background. "${b.headline}" bold. Poll area. Yellow accent. "@timecollectorcol" bottom.`,
};

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
  };
}

function canvaRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : "";
    const options = {
      hostname: "api.canva.com",
      path,
      method,
      headers: {
        "Authorization": "Bearer " + CANVA_TOKEN,
        "Content-Type": "application/json",
        ...(data ? { "Content-Length": Buffer.byteLength(data) } : {}),
      },
    };
    const req = https.request(options, (res) => {
      let raw = "";
      res.on("data", (c) => raw += c);
      res.on("end", () => { try { resolve(JSON.parse(raw)); } catch(e) { resolve({ raw }); } });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function generateDesign(brief) {
  const query = (TYPE_PROMPTS[brief.type] || TYPE_PROMPTS.news)(brief);

  // 1. Start generation job
  const gen = await canvaRequest("POST", "/rest/v1/designs/generate", {
    design_type: { type: "preset", name: "instagram_post" },
    query,
    brand_kit_id: CANVA_BRAND_KIT,
  });

  if (!gen.job?.id) throw new Error("Generate failed: " + JSON.stringify(gen));
  const jobId = gen.job.id;

  // 2. Poll for result
  for (let i = 0; i < 20; i++) {
    await sleep(2500);
    const poll = await canvaRequest("GET", `/rest/v1/designs/generate/${jobId}`);
    if (poll.job?.status === "success") {
      const designs = poll.job.result?.generated_designs || [];
      if (!designs.length) throw new Error("No designs generated");

      // 3. Convert first candidate to editable design
      const convert = await canvaRequest("POST", "/rest/v1/designs", {
        design_type: { type: "preset", name: "instagram_post" },
        asset_id: designs[0].candidate_id,
      });

      const editUrl = convert.design?.urls?.edit_url || designs[0].url;
      return {
        editUrl,
        jobId,
        candidates: designs.map(d => ({
          id: d.candidate_id,
          thumbnail: d.thumbnail?.url,
          url: d.url,
        })),
      };
    }
    if (poll.job?.status === "failed") throw new Error("Canva generation failed");
  }
  throw new Error("Timed out waiting for Canva");
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(200, corsHeaders());
    res.end();
    return;
  }

  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/health") {
    res.writeHead(200, corsHeaders());
    res.end(JSON.stringify({ ok: true, canva: !!CANVA_TOKEN }));
    return;
  }

  if (url.pathname === "/generate-canva" && req.method === "POST") {
    let body = "";
    req.on("data", c => body += c);
    req.on("end", async () => {
      try {
        if (!CANVA_TOKEN) {
          res.writeHead(400, corsHeaders());
          res.end(JSON.stringify({ error: "CANVA_TOKEN not set in environment variables" }));
          return;
        }
        const brief = JSON.parse(body);
        const result = await generateDesign(brief);
        res.writeHead(200, corsHeaders());
        res.end(JSON.stringify({ success: true, ...result }));
      } catch(e) {
        res.writeHead(500, corsHeaders());
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  res.writeHead(404, corsHeaders());
  res.end(JSON.stringify({ error: "Not found" }));
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log("✅ TC Backend running on port " + PORT);
  console.log("   Canva: " + (CANVA_TOKEN ? "✓ Connected" : "✗ Add CANVA_TOKEN env var"));
});
