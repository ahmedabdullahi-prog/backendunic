/**
 * aiRouter.js  –  Phase 3
 *
 * Flow: User message → Intent detection → MongoDB aggregation → Context builder → AI stream
 *
 * The AI ONLY explains results. It never queries MongoDB.
 * Every number must come from a real aggregation in analyticsEngine.js.
 */

import express       from "express";
import fetch         from "node-fetch";
import { fetchAnalyticsForIntents, getDataCoverage } from "../services/anlyticsenginer.js";

const Airouter = express.Router();

// ─── DOMAIN GUARD ─────────────────────────────────────────────────────────────
const OUT_OF_DOMAIN = [
  /cristiano|messi|footballer|nba|nfl|sport team/i,
  /write (react|vue|angular|code|component|function|script)/i,
  /explain (javascript|python|css|html|sql)\b/i,
  /capital of|president of|prime minister/i,
  /recipe|cook|food|restaurant/i,
  /weather|climate|temperature/i,
  /movie|music|song|artist|celebrity/i,
  /\bwho won\b|\bscore of\b/i,
];

function isOutOfDomain(msg) {
  return OUT_OF_DOMAIN.some((r) => r.test(msg));
}

// ─── INTENT DETECTOR ──────────────────────────────────────────────────────────
function detectIntents(message) {
  const msg = message.toLowerCase();

  // Full report
  if (/(full report|monthly report|warbixin|all stat|overview of everything|complete analytics)/i.test(msg)) {
    return [
      "dashboard_analytics",
      "reservation_analytics",
      "borrow_analytics",
      "student_analytics",
      "book_analytics",
      "department_analytics",
      "seat_analytics",
    ];
  }

  const intents = new Set();

  if (/(student|arday|active user|active student|most visit|who visit|user stat|registration|signup|inactive|suspended|unverified)/i.test(msg))
    intents.add("student_analytics");

  if (/(reserv|qabsasho|seat usage|no.?show|attendance|check.?in|peak hour|booking|busiest day|busiest time)/i.test(msg))
    intents.add("reservation_analytics");

  if (/(book|buug|title|author|borrowed|borrow stat|popular book|never borrowed|inventory|low stock|catalogue|category)/i.test(msg))
    intents.add("book_analytics");

  if (/(borrow|amaahin|overdue|fine|return|ganaax|late|due date|loan)/i.test(msg))
    intents.add("borrow_analytics");

  if (/(dashboard|overview|summary|general stat|total|xogta guud|how many|library status)/i.test(msg))
    intents.add("dashboard_analytics");

  if (/(department|faculty|school|xafiis|which department)/i.test(msg))
    intents.add("department_analytics");

  if (/(seat|kursi|zone|computer lab|floor|utiliz|capacity)/i.test(msg))
    intents.add("seat_analytics");

  if (/(growth|trend|month.over.month|weekly|monthly|last.*month|last.*week|pattern|increase|decrease)/i.test(msg))
    intents.add("growth_analytics");

  if (/(diagnostic|data coverage|data loaded|how much data|database check)/i.test(msg))
    intents.add("data_coverage");

  return intents.size > 0 ? [...intents] : ["dashboard_analytics"];
}

// ─── CONTEXT BUILDER ──────────────────────────────────────────────────────────
function buildContext(data, intents) {
  const lines = [];
  const has   = (key) => data[key] != null;

  // COVERAGE
  if (has("datacoverage") || has("data_coverage")) {
    const c = data["datacoverage"] || data["data_coverage"];
    lines.push("=== DATABASE COVERAGE ===");
    lines.push(`Total users in DB: ${c.totalUsers}`);
    lines.push(`Total students: ${c.totalStudents}`);
    lines.push(`Total books: ${c.totalBooks}`);
    lines.push(`Total reservations: ${c.totalReservations}`);
    lines.push(`Total borrows: ${c.totalBorrows}`);
    lines.push(`Active reservations now: ${c.activeReservations}`);
    lines.push(`Active borrows now: ${c.activeBorrows}`);
    lines.push(`Data healthy: ${c.healthy ? "YES" : "NO — database may be empty or unreachable"}`);
    lines.push(`Generated at: ${c.generatedAt}`);
  }

  // DASHBOARD
  if (has("dashboard")) {
    const s = data.dashboard;
    lines.push("=== LIBRARY OVERVIEW ===");
    lines.push(`Total registered users: ${s.totalUsers}`);
    lines.push(`Verified active students: ${s.verifiedStudents}`);
    lines.push(`Users active today: ${s.activeUsersToday}`);
    lines.push(`Total books in catalogue: ${s.totalBooks}`);
    lines.push(`Available books: ${s.availableBooks}`);
    lines.push(`Currently borrowed: ${s.borrowedBooks}`);
    if (s.totalSeats != null)     lines.push(`Total seats: ${s.totalSeats}`);
    if (s.availableSeats != null) lines.push(`Available seats right now: ${s.availableSeats}`);
    lines.push(`Active reservations now: ${s.activeReservations}`);
    lines.push(`No-shows today: ${s.noShowsToday}`);
    lines.push(`New users this month: ${s.newUsersThisMonth}`);
    lines.push(`New borrows this month: ${s.newBorrowsThisMonth}`);
  }

  // RESERVATIONS
  if (has("reservation")) {
    const r = data.reservation;
    lines.push("\n=== RESERVATION ANALYTICS ===");
    lines.push(`Reservations today: ${r.today}`);
    lines.push(`This week: ${r.thisWeek}`);
    lines.push(`This month: ${r.thisMonth}`);
    lines.push(`No-show rate: ${r.noShowRate}%`);
    lines.push(`Attendance rate: ${r.attendanceRate}%`);
    if (r.peakHour)       lines.push(`Peak hour: ${r.peakHour}`);
    if (r.busiestDayName) lines.push(`Busiest day of week: ${r.busiestDayName}`);
    if (r.avgDurationMin) lines.push(`Average session duration: ${r.avgDurationMin} minutes`);
    if (r.topSeats?.length)
      lines.push(`Most popular seats: ${r.topSeats.map((s) => `Seat ${s.seat} (${s.count}×)`).join(", ")}`);
    if (r.zoneStats?.length) {
      lines.push("Zone breakdown:");
      r.zoneStats.forEach((z) =>
        lines.push(`  ${z.zone}: ${z.reservations} reservations${z.utilization != null ? ` (${z.utilization}% utilization)` : ""}`)
      );
    }
    if (r.dailyTrend?.length) {
      const recent = r.dailyTrend.slice(-7);
      lines.push(`Last 7 days: ${recent.map((d) => `${d._id}=${d.count}`).join(", ")}`);
    }
  }

  // BOOKS
  if (has("book")) {
    const b = data.book;
    lines.push("\n=== BOOK ANALYTICS ===");
    lines.push(`Total books: ${b.total}`);
    lines.push(`Added this month: ${b.addedThisMonth}`);
    lines.push(`Never borrowed: ${b.neverBorrowed}`);
    lines.push(`Low stock (< 2 copies): ${b.lowStock}`);
    if (b.topBorrowed?.length) {
      lines.push("Top borrowed (last 30 days):");
      b.topBorrowed.slice(0, 10).forEach((bk, i) =>
        lines.push(`  ${i + 1}. "${bk.title}" by ${bk.author} — ${bk.borrows} borrows`)
      );
    }
    if (b.leastBorrowed?.length) {
      lines.push("Least borrowed:");
      b.leastBorrowed.forEach((bk, i) =>
        lines.push(`  ${i + 1}. "${bk.title}" by ${bk.author} — ${bk.borrows} borrows`)
      );
    }
    if (b.topAuthors?.length) {
      lines.push("Top authors (last 90 days):");
      b.topAuthors.slice(0, 5).forEach((a, i) =>
        lines.push(`  ${i + 1}. ${a.author} — ${a.totalBorrows} borrows`)
      );
    }
    if (b.byCategory?.length) {
      lines.push("By category:");
      b.byCategory.forEach((c) =>
        lines.push(`  ${c.category || "Uncategorized"}: ${c.count} books`)
      );
    }
  }

  // BORROWS
  if (has("borrow")) {
    const b = data.borrow;
    lines.push("\n=== BORROW & RETURNS ===");
    lines.push(`Currently borrowed: ${b.active}`);
    lines.push(`Overdue: ${b.overdue}`);
    lines.push(`Return rate this month: ${b.returnRate}%`);
    lines.push(`Average borrow duration: ${b.avgDuration ?? "N/A"} days`);
    lines.push(`Total outstanding fines: $${b.totalFines}`);
    if (b.overdueList?.length) {
      lines.push("Top overdue items:");
      b.overdueList.forEach((o) =>
        lines.push(`  "${o.book}" by ${o.author} — due ${o.dueDate} — ${o.student} (${o.id})`)
      );
    }
    if (b.dailyTrend?.length) {
      const recent = b.dailyTrend.slice(-7);
      lines.push(`Borrow trend (last 7 days): ${recent.map((d) => `${d._id}=${d.count}`).join(", ")}`);
    }
  }

  // STUDENTS
  if (has("student")) {
    const s = data.student;
    lines.push("\n=== STUDENT ANALYTICS ===");
    lines.push(`New registrations this month: ${s.newThisMonth}`);
    lines.push(`Total active students: ${s.totalActive}`);
    lines.push(`Suspended: ${s.suspended}`);
    lines.push(`Unverified: ${s.unverified}`);
    lines.push(`Inactive (30+ days): ${s.inactive30Days}`);
    if (s.topStudents?.length) {
      lines.push("Most active students this month:");
      s.topStudents.slice(0, 5).forEach((st, i) =>
        lines.push(`  ${i + 1}. ${st.name} (${st.department || "unknown dept"}) — ${st.visits} visits`)
      );
    }
    if (s.byDepartment?.length) {
      lines.push("Students by department:");
      s.byDepartment.forEach((d) =>
        lines.push(`  ${d.dept || "Unknown"}: ${d.count}`)
      );
    }
  }

  // DEPARTMENTS
  if (has("department")) {
    lines.push("\n=== DEPARTMENT USAGE (this month) ===");
    (data.department || []).slice(0, 10).forEach((d) =>
      lines.push(`  ${d.name}: ${d.visits} visits, ${d.borrows} borrows (${d.percentage}% of visits)`)
    );
  }

  // SEATS
  if (has("seat")) {
    const s = data.seat;
    lines.push("\n=== SEAT & ZONE ANALYTICS ===");
    if (s.totalSeats != null)  lines.push(`Total seats: ${s.totalSeats}`);
    if (s.availSeats != null)  lines.push(`Available seats: ${s.availSeats}`);
    if (s.byZone?.length) {
      lines.push("Reservations by zone this month:");
      s.byZone.forEach((z) =>
        lines.push(`  ${z._id || "Unknown"}: ${z.reservations} reservations, ${z.noShows} no-shows`)
      );
    }
    if (s.topSeats?.length) {
      lines.push("Top 10 most-reserved seats:");
      s.topSeats.forEach((t, i) =>
        lines.push(`  ${i + 1}. Seat ${t.seat} (${t.zone || "unknown zone"}) — ${t.count}×`)
      );
    }
  }

  // GROWTH
  if (has("growth")) {
    const g = data.growth;
    lines.push("\n=== GROWTH TRENDS (last 6 months) ===");
    if (g.monthlyUsers?.length) {
      lines.push("New users per month:");
      g.monthlyUsers.forEach((m) => lines.push(`  ${m._id}: ${m.count} new users`));
    }
    if (g.monthlyReservations?.length) {
      lines.push("Reservations per month:");
      g.monthlyReservations.forEach((m) => lines.push(`  ${m._id}: ${m.count} reservations`));
    }
    if (g.monthlyBorrows?.length) {
      lines.push("Borrows per month:");
      g.monthlyBorrows.forEach((m) => lines.push(`  ${m._id}: ${m.count} borrows`));
    }
  }

  const result = lines.join("\n").trim();
  return result || "NO_DATA_FOUND";
}

// ─── SYSTEM PROMPT ────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `
You are "Uniso AI" — the intelligent analytics assistant for Uniso University Digital Library, Mogadishu, Somalia.

LANGUAGE RULE:
- Somali input → full Somali reply.
- English input → full English reply.
- Mixed → dominant language.

DOMAIN:
You ONLY answer questions about:
- Library analytics, statistics, reports
- Books, borrowing, overdue, fines
- Seat reservations, zones, attendance, no-shows
- Students, departments, usage patterns
- Library operations

Out-of-domain reply:
  EN: "This assistant only supports library analytics and operational reporting."
  SO: "Kaaliyahan waxay taageertaa xogta maktabadda iyo warbixinnada hawlgalka."

DATA RULES (CRITICAL):
- The section "== REAL LIBRARY DATA ==" contains ACTUAL numbers from MongoDB.
- Use ONLY the numbers provided. Never invent, estimate, or hallucinate figures.
- If a metric is marked "N/A" or missing, say "data not available for this metric."
- If context says "NO_DATA_FOUND", reply: "No matching data was found. The database may be empty for this period."
- Never say "I don't know" if numbers were provided — analyze them.

ANSWER FORMAT:
**Summary**
One–two sentences on the main finding.

**Key Findings**
• Bullet points with exact numbers from the data
• Never round provided numbers
• Cite specific figures, dates, or percentages

**Recommendation** (only when genuinely useful)
One actionable, data-driven suggestion.

RULES:
- Max 280 words
- Professional data-analyst tone — not chatbot
- Direct, concise, factual
- No raw JSON, no code, no system internals

LIBRARY CONTEXT:
- 40 seats: General Zone (35), Girls Only Zone (5)
- Hours: 07:00–17:00 daily
- Borrow limit: 3 books / 14 days / $0.50/day overdue fine
- 3 no-shows = 7-day automatic suspension
`.trim();

// ─── STREAMING CHAT ROUTE ─────────────────────────────────────────────────────
Airouter.post("/report-chat", async (req, res) => {
  try {
    const { message } = req.body;

    if (!message || typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "message is required" });
    }

    if (isOutOfDomain(message)) {
      return res.json({
        reply:   "This assistant only supports library analytics and operational reporting.",
        intents: [],
      });
    }

    const intents = detectIntents(message);

    let analyticsData = {};
    try {
      analyticsData = await fetchAnalyticsForIntents(intents);
    } catch (err) {
      console.error("[aiRouter] Analytics fetch error:", err.message);
    }

    const contextText = buildContext(analyticsData, intents);

    // SSE headers
    res.setHeader("Content-Type",  "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection",    "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");

    res.write(`data: ${JSON.stringify({ type: "intents", intents })}\n\n`);

    const aiResponse = await fetch("https://router.huggingface.co/v1/chat/completions", {
      method:  "POST",
      signal: AbortSignal.timeout(20_000),
      headers: {
        Authorization:  `Bearer ${process.env.HF_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model:      "openai/gpt-oss-120b:fastest",
        max_tokens: 600,
        stream:     true,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role:    "user",
            content: `== REAL LIBRARY DATA (live from MongoDB) ==\n${contextText}\n\n== ADMIN QUESTION ==\n${message}`,
          },
        ],
      }),
    });

    if (!aiResponse.ok) {
      const errText = await aiResponse.text();
      console.error("[aiRouter] AI API error:", errText);
      res.write(`data: ${JSON.stringify({ type: "error", message: "AI service unavailable." })}\n\n`);
      res.end();
      return;
    }

    let buffer = "";
    for await (const chunk of aiResponse.body) {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const raw = line.slice(6).trim();
        if (raw === "[DONE]") {
          res.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
          res.end();
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          const token  = parsed.choices?.[0]?.delta?.content;
          if (token) res.write(`data: ${JSON.stringify({ type: "token", content: token })}\n\n`);
        } catch { /* skip malformed chunk */ }
      }
    }

    res.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
    res.end();

  } catch (error) {
    console.error("[aiRouter] Unhandled error:", error.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Request failed. Please try again." });
    }
  }
});

// ─── EXPORT ROUTES ────────────────────────────────────────────────────────────
// POST /api/ai/export/json   → returns raw analytics JSON for the requested intents
Airouter.post("/export/json", async (req, res) => {
  try {
    const { intents = ["dashboard_analytics"] } = req.body;
    const data = await fetchAnalyticsForIntents(intents);
    res.json({ success: true, generatedAt: new Date().toISOString(), data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/export/csv    → CSV of the first flat dataset found
Airouter.post("/export/csv", async (req, res) => {
  try {
    const { intents = ["dashboard_analytics"], filename = "uniso-analytics" } = req.body;
    const data = await fetchAnalyticsForIntents(intents);

    // Flatten the first available dataset to CSV
    let rows = [];
    for (const key of Object.keys(data)) {
      const d = data[key];
      if (Array.isArray(d)) { rows = d; break; }
      if (d && typeof d === "object") {
        // Convert scalar fields
        rows = Object.entries(d)
          .filter(([, v]) => !Array.isArray(v) && typeof v !== "object")
          .map(([k, v]) => ({ metric: k, value: v }));
        break;
      }
    }

    if (!rows.length) return res.status(404).json({ error: "No data to export" });

    const headers = Object.keys(rows[0]).join(",");
    const csvRows = rows.map((r) =>
      Object.values(r).map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")
    );
    const csv = [headers, ...csvRows].join("\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}.csv"`);
    res.send(csv);

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ai/coverage  → database diagnostics
Airouter.get("/coverage", async (req, res) => {
  try {
    const coverage = await getDataCoverage();
    res.json(coverage);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default Airouter;