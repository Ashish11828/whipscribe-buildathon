/**
 * Atomic JSON persistence for LectureLoop (`data/store.json`).
 * Persists in-flight WhipScribe job IDs + claim tokens so polling survives browser
 * tab closes and server restarts.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeWeakSpotWeight, computeMasteryPercent } from "./mastery.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "../data");
const STORE_PATH = path.join(DATA_DIR, "store.json");

function createSampleLecture() {
  const cards = [
    {
      id: "card-demo-1",
      title: "Jacobian Singularity Condition",
      topic: "Kinematics",
      explanation: "A 6-DOF manipulator hits a kinematic singularity whenever det(J(q)) = 0, causing loss of at least one end-effector degree of freedom and unbounded joint velocities near the boundary.",
      quote: "Whenever the determinant of the geometric Jacobian drops to zero, the manipulator loses rank and tiny Cartesian motions demand infinite joint velocities.",
      start_sec: 14,
      end_sec: 29,
      attempts: 3,
      correct: 1,
      streak: 0
    },
    {
      id: "card-demo-2",
      title: "Damped Least-Squares (Levenberg-Marquardt) Inverse",
      topic: "Kinematics",
      explanation: "Replace J⁻¹ with Jᵀ(JJᵀ + λ²I)⁻¹ near singularities to trade small tracking error for bounded, physically safe joint velocities.",
      quote: "In practice we never invert J directly near a wrist singularity; adding a damping term lambda squared keeps joint speeds finite at the cost of a tiny steady-state offset.",
      start_sec: 48,
      end_sec: 64,
      attempts: 2,
      correct: 1,
      streak: 1
    },
    {
      id: "card-demo-3",
      title: "Nyquist Stability & Right-Half-Plane Poles",
      topic: "Control Systems",
      explanation: "Closed-loop stability requires Z = N + P = 0, where P is the count of open-loop RHP poles and N is clockwise encirclements of (-1, 0).",
      quote: "Students always forget P: if your open-loop plant already has one pole in the right-half plane, you need one counter-clockwise encirclement of minus one just to stabilize it.",
      start_sec: 92,
      end_sec: 109,
      attempts: 2,
      correct: 0,
      streak: 0
    },
    {
      id: "card-demo-4",
      title: "Gain Margin vs Phase Margin Trade-off",
      topic: "Control Systems",
      explanation: "Increasing proportional gain raises crossover frequency and speeds response but erodes phase margin, pushing the system closer to sustained oscillation.",
      quote: "Cranking up proportional gain buys faster rise time, yet it pushes gain crossover right into the phase lag cliff and shrinks your phase margin.",
      start_sec: 136,
      end_sec: 152,
      attempts: 2,
      correct: 2,
      streak: 2
    }
  ].map((c) => ({
    ...c,
    weak_weight: computeWeakSpotWeight(c),
    mastery_pct: computeMasteryPercent(c)
  }));

  return {
    id: "lec-sample-gate-ra",
    job_id: null,
    claim_token: null,
    is_sample: true,
    title: "Week 4: Robot Kinematics & Nyquist Stability (Sample Lecture)",
    source: "sample",
    source_label: "Built-in GATE RA Sample · Add your own recording or URL to run live on WhipScribe",
    status: "ready",
    progress: 100,
    locked: false,
    speech_detected: true,
    duration_sec: 165,
    language: "en",
    engine: "sample-grounded",
    created_at: new Date().toISOString(),
    summary:
      "Covers kinematic singularities via det(J(q)) = 0, why damped least-squares protects physical actuators near wrist singularities, and how open-loop RHP poles change the Nyquist encirclement requirement.",
    topics: ["Kinematics", "Control Systems"],
    playback_url: null,
    segments: [
      { start: 0, end: 14, text: "Welcome to Week 4 revision for GATE Robotics and Automation. Today we connect differential kinematics with frequency-domain stability." },
      { start: 14, end: 29, text: "Whenever the determinant of the geometric Jacobian drops to zero, the manipulator loses rank and tiny Cartesian motions demand infinite joint velocities." },
      { start: 29, end: 48, text: "You can spot workspace-boundary singularities visually when the arm stretches completely straight, or internal wrist singularities when two joint axes align." },
      { start: 48, end: 64, text: "In practice we never invert J directly near a wrist singularity; adding a damping term lambda squared keeps joint speeds finite at the cost of a tiny steady-state offset." },
      { start: 64, end: 92, text: "Now switch gears to Control Systems — the single highest-yield mistake on GATE mock exams is miscounting encirclements on the Nyquist plot." },
      { start: 92, end: 109, text: "Students always forget P: if your open-loop plant already has one pole in the right-half plane, you need one counter-clockwise encirclement of minus one just to stabilize it." },
      { start: 109, end: 136, text: "Let's check the formula Z equals N plus P. For closed-loop stability we need Z equal to zero, meaning N must equal minus P." },
      { start: 136, end: 152, text: "Cranking up proportional gain buys faster rise time, yet it pushes gain crossover right into the phase lag cliff and shrinks your phase margin." },
      { start: 152, end: 165, text: "Review those two derivations before Sunday's CBT mock and mark any question you miss so you jump straight back to the audio." }
    ],
    cards,
    quiz: [
      {
        id: "q-demo-3",
        card_id: "card-demo-3",
        topic: "Control Systems",
        prompt: "An open-loop plant has P = 1 pole in the right-half s-plane. What must the Nyquist plot do around (-1, 0) for closed-loop stability (Z = 0)?",
        options: [
          "Make 1 counter-clockwise encirclement of (-1, 0) so N = -1",
          "Make 0 encirclements of (-1, 0) so N = 0",
          "Make 1 clockwise encirclement of (-1, 0) so N = +1",
          "Pass directly through (-1, 0) at the gain crossover frequency"
        ],
        answer_index: 0,
        explanation: "Because Z = N + P must equal 0, P = 1 requires N = -1 (one counter-clockwise encirclement).",
        quote: cards[2].quote,
        start_sec: 92,
        end_sec: 109
      },
      {
        id: "q-demo-1",
        card_id: "card-demo-1",
        topic: "Kinematics",
        prompt: "What happens physically when a 6-DOF robot approaches a configuration where det(J(q)) = 0?",
        options: [
          "The manipulator loses at least one Cartesian DOF and inverse-kinematic joint speeds blow up",
          "The manipulator gains an extra redundant degree of freedom for obstacle avoidance",
          "Joint torques automatically drop to zero across all actuators",
          "The forward kinematics equation ceases to have a unique position"
        ],
        answer_index: 0,
        explanation: "Rank drop in J(q) removes a Cartesian motion direction and makes J⁻¹ unbounded.",
        quote: cards[0].quote,
        start_sec: 14,
        end_sec: 29
      },
      {
        id: "q-demo-2",
        card_id: "card-demo-2",
        topic: "Kinematics",
        prompt: "Why do controllers use damped least-squares Jᵀ(JJᵀ + λ²I)⁻¹ near a wrist singularity?",
        options: [
          "It keeps joint velocities bounded at the trade-off of a small tracking offset",
          "It guarantees zero steady-state Cartesian error at exact singularity",
          "It eliminates the need to measure joint angles from encoders",
          "It increases closed-loop proportional gain without changing phase margin"
        ],
        answer_index: 0,
        explanation: "Damping λ² regularizes singular values so actuators never receive infinite velocity commands.",
        quote: cards[1].quote,
        start_sec: 48,
        end_sec: 64
      },
      {
        id: "q-demo-4",
        card_id: "card-demo-4",
        topic: "Control Systems",
        prompt: "What is the typical trade-off of raising proportional gain K significantly in a loop with phase lag?",
        options: [
          "Faster rise time, but reduced phase margin and higher oscillation risk",
          "Slower rise time with dramatically wider phase margin",
          "Lower steady-state error with zero effect on crossover frequency",
          "Removal of all right-half-plane poles from the open-loop plant"
        ],
        answer_index: 0,
        explanation: "Higher K shifts gain crossover rightward where phase lag is steeper, eroding phase margin.",
        quote: cards[3].quote,
        start_sec: 136,
        end_sec: 152
      }
    ]
  };
}

export class LectureStore {
  constructor(storePath = STORE_PATH) {
    this.storePath = storePath;
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    this.state = this._load();
  }

  _load() {
    if (fs.existsSync(this.storePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
        if (parsed && Array.isArray(parsed.lectures)) return parsed;
      } catch (_) {}
    }
    const seeded = { lectures: [createSampleLecture()] };
    this._save(seeded);
    return seeded;
  }

  _save(data = this.state) {
    const tmp = `${this.storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, this.storePath);
  }

  list() {
    return this.state.lectures;
  }

  get(id) {
    return this.state.lectures.find((l) => l.id === id) || null;
  }

  findByJobId(jobId) {
    return this.state.lectures.find((l) => l.job_id === jobId) || null;
  }

  upsert(lecture) {
    const idx = this.state.lectures.findIndex((l) => l.id === lecture.id);
    if (idx >= 0) {
      this.state.lectures[idx] = lecture;
    } else {
      this.state.lectures.unshift(lecture);
    }
    this._save();
    return lecture;
  }

  remove(id) {
    const before = this.state.lectures.length;
    this.state.lectures = this.state.lectures.filter((l) => l.id !== id);
    if (this.state.lectures.length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  searchQuotes(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    const hits = [];
    for (const lec of this.state.lectures) {
      if (lec.status !== "ready") continue;
      for (const seg of lec.segments || []) {
        if (String(seg.text || "").toLowerCase().includes(q)) {
          hits.push({
            lecture_id: lec.id,
            lecture_title: lec.title,
            job_id: lec.job_id,
            is_sample: Boolean(lec.is_sample),
            start_sec: Number(seg.start || 0),
            end_sec: Number(seg.end || 0),
            text: seg.text
          });
        }
      }
    }
    return hits.slice(0, 40);
  }
}
