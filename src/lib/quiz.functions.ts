// Quiz server functions — startQuiz, submitAnswer, finishQuiz, leaderboards.
// Scoring is authoritative on the server; correct answers never leave the
// server until an answer is submitted for that fact.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { applyPoints, awardXp } from "./account.functions";
import { awardAmountForUser } from "./vipStatus";

let _admin: Awaited<ReturnType<typeof loadAdmin>> | null = null;
async function loadAdmin() {
  const m = await import("@/integrations/supabase/client.server");
  return m.supabaseAdmin;
}
async function admin() {
  if (!_admin) _admin = await loadAdmin();
  return _admin;
}

// ---------------- Types ----------------

export type Difficulty = "easy" | "medium" | "hard" | "expert";

export type QuizQuestionPublic = {
  fact_id: string;
  category: string | null;
  difficulty: Difficulty;
  question: string;
  choices: string[]; // 4 entries, order shuffled server-side
  fun_fact: string | null;
  /** The fact's public code, to link to its page from the results. */
  code: string | null;
};

export type QuizStartResult = {
  session_id: string;
  category: string | null;
  difficulty: Difficulty;
  question_count: number;
  questions: QuizQuestionPublic[];
};

export type AnswerResult = {
  correct: boolean;
  correct_index: number;
  correct_answer: string;
  explanation: string | null;
  points_awarded: number;
  current_streak: number;
  best_streak: number;
};

export type FinishResult = {
  session_id: string;
  score: number;
  correct_count: number;
  question_count: number;
  accuracy: number;
  perfect: boolean;
  bonus_points: number;
  xp_delta: number;
  unlocked_achievements: string[];
};

export type LeaderboardEntry = {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_id: string | null;
  xp?: number;
  quiz_score?: number;
  week_score?: number;
  best_score?: number;
  quizzes_played?: number;
  questions_answered?: number;
  correct_answered?: number;
  best_this_week?: number;
};

// ---------------- Constants ----------------

const LENGTH_DEFAULT = 5;
const LENGTH_MIN = 3;
const LENGTH_MAX = 10;
const SPEED_BONUS_MS = 5000;
const DIFF_MULTIPLIER: Record<Difficulty, number> = {
  easy: 1,
  medium: 1.25,
  hard: 1.5,
  expert: 2,
};

// ---------------- Helpers ----------------

/** For tables newer than the generated Supabase types. */
function untyped(client: unknown): import("@supabase/supabase-js").SupabaseClient {
  return client as import("@supabase/supabase-js").SupabaseClient;
}

/**
 * Points for one answer. `difficulty` is the question's own stored
 * difficulty and `msTaken` is measured on the server.
 */
export function scoreAnswer(correct: boolean, msTaken: number, difficulty: Difficulty): number {
  if (!correct) return 0;
  let points = 10;
  if (clampMs(msTaken) < SPEED_BONUS_MS) points += 5;
  return Math.round(points * (DIFF_MULTIPLIER[difficulty] ?? 1));
}

export function clampMs(ms: number): number {
  return Math.max(500, Math.min(ms, 60_000));
}

/**
 * How long a question took, timed by the server: from when its answers were
 * revealed or, when no reveal was recorded, from the previous answer (or the
 * quiz start), which is never shorter than the real time.
 */
export function serverMsTaken(
  nowMs: number,
  servedAt: string | null,
  lastAnswerAt: string | null,
  startedAt: string,
): number {
  const from = Date.parse(servedAt ?? lastAnswerAt ?? startedAt);
  return Number.isFinite(from) ? Math.max(0, nowMs - from) : 60_000;
}

function isDifficulty(v: unknown): v is Difficulty {
  return v === "easy" || v === "medium" || v === "hard" || v === "expert";
}

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Writes text for a prompt with the shared AI cascade (Groq, OpenRouter, Pollinations, Lovable). */
type AiClient = (prompt: string) => Promise<string>;

/** Target word count for the correct answer + distractors, per difficulty.
 *  Every question is a "Why …?" so answers need enough room to read as a
 *  reason. Kept short & friendly, not brutally clipped. */
export const WORDS_FOR: Record<Difficulty, number> = {
  easy: 6,
  medium: 8,
  hard: 10,
  expert: 12,
};

export function wordCount(s: string) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export function trimToWords(s: string, n: number) {
  const words = s
    .trim()
    .replace(/[.!?…]+$/g, "")
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, n).join(" ");
}

/**
 * Prettify a short answer for consistent display:
 * - collapse whitespace
 * - strip wrapping quotes and trailing sentence punctuation
 * - capitalize the first character (preserves ALLCAPS acronyms)
 */
export function prettifyAnswer(s: string) {
  let t = s
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "");
  t = t.replace(/[.!?…,;:\s]+$/g, "");
  if (!t) return t;
  const first = t.charAt(0);
  if (/[a-z]/.test(first)) t = first.toUpperCase() + t.slice(1);
  return t;
}

/**
 * Server-side guarantee that a stored quiz row is consistent with the
 * grading logic: non-empty correct_answer, capped to the difficulty's word
 * budget; exactly 3 distinct distractors, same cap, none matching the
 * correct answer (case-insensitive); safe explanation length.
 */
export function sanitizeQuizRow(input: {
  correct_answer: unknown;
  distractors: unknown;
  explanation?: unknown;
  difficulty: Difficulty;
  fallbackAnswer: string;
}): { correct_answer: string; distractors: string[]; explanation: string } | null {
  const target = WORDS_FOR[input.difficulty];
  const rawCorrect =
    typeof input.correct_answer === "string" && input.correct_answer.trim()
      ? input.correct_answer
      : input.fallbackAnswer;
  const correct = prettifyAnswer(
    trimToWords(rawCorrect, target) || trimToWords(input.fallbackAnswer, target),
  );
  if (!correct || wordCount(correct) === 0) return null;

  const lc = correct.toLowerCase();
  const seen = new Set<string>([lc]);
  const distractors: string[] = [];
  if (Array.isArray(input.distractors)) {
    for (const d of input.distractors) {
      const t = prettifyAnswer(trimToWords(String(d ?? ""), target));
      const key = t.toLowerCase();
      if (t && !seen.has(key)) {
        seen.add(key);
        distractors.push(t);
        if (distractors.length === 3) break;
      }
    }
  }
  if (distractors.length !== 3) return null;

  const explanation =
    typeof input.explanation === "string" && input.explanation.trim()
      ? input.explanation.trim().slice(0, 300)
      : input.fallbackAnswer.slice(0, 300);

  return { correct_answer: correct, distractors, explanation };
}

async function generateDistractors(
  ai: AiClient | null,
  fact: { question: string; answer: string; category: string | null },
  difficulty: Difficulty,
): Promise<{ answer: string; distractors: string[]; explanation: string }> {
  const target = WORDS_FOR[difficulty];
  const fallback = () => {
    const short = trimToWords(fact.answer, target) || fact.answer;
    return {
      answer: short,
      distractors: [
        "Because of magic dust",
        "Because nobody has decided",
        "Because the moon says so",
      ].map((d) => trimToWords(d, target) || d),
      explanation: fact.answer,
    };
  };
  if (!ai) return fallback();
  try {
    const prompt =
      `You are writing a fun, friendly multiple-choice trivia quiz for curious kids and adults.\n` +
      `Every question is a "Why ...?" question, so every choice MUST read like a reason ` +
      `(imagine it following the word "Because"). Answers should make sense and be easy to understand.\n\n` +
      `Question: ${fact.question}\n` +
      `Reference answer: ${fact.answer}\n` +
      `Category: ${fact.category ?? "general"}\n` +
      `Difficulty: ${difficulty} (target = about ${target} words per choice, max ${target})\n\n` +
      `Return ONLY valid JSON of the form:\n` +
      `{"answer":"...","distractors":["A","B","C"],"explanation":"..."}\n` +
      `Rules:\n` +
      `- "answer" is the correct reason, simple and clear, up to ${target} words. Do NOT start with "Because".\n` +
      `- Each distractor is also a reason, up to ${target} words, plausible-sounding but clearly WRONG and a bit playful.\n` +
      `- All 4 choices share the same tone, style and rough length. No trailing punctuation.\n` +
      `- Do NOT paraphrase the correct answer inside the distractors.\n` +
      `- Keep it kind and age-friendly. No scary, gross, or adult content.\n` +
      `- Explanation: 1-2 friendly sentences, no more than 220 chars, explaining WHY the answer is right.`;
    const text = await ai(prompt);
    const cleaned = text
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end === -1) return fallback();
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
      answer?: unknown;
      distractors?: unknown;
      explanation?: unknown;
    };
    const rawAnswer =
      typeof parsed.answer === "string" && parsed.answer.trim()
        ? parsed.answer.trim()
        : fact.answer;
    const answer =
      trimToWords(rawAnswer, target) || trimToWords(fact.answer, target) || fact.answer;
    const distractors = Array.isArray(parsed.distractors)
      ? parsed.distractors
          .map((d) => trimToWords(String(d), target))
          .filter((d) => d && d.toLowerCase() !== answer.toLowerCase())
          .slice(0, 3)
      : [];
    if (distractors.length < 3 || wordCount(answer) === 0) return fallback();
    const explanation =
      typeof parsed.explanation === "string" && parsed.explanation.trim()
        ? parsed.explanation.trim().slice(0, 300)
        : fact.answer;
    return { answer, distractors, explanation };
  } catch (err) {
    console.warn("[quiz] distractor gen failed:", err);
    return fallback();
  }
}

/** Difficulty picker based on answer length + fact freshness heuristics. */
function inferDifficulty(answerLen: number): Difficulty {
  if (answerLen < 40) return "easy";
  if (answerLen < 90) return "medium";
  if (answerLen < 160) return "hard";
  return "expert";
}

// ---------------- startQuiz ----------------

export const startQuiz = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        category: z.string().min(1).max(40).optional(),
        difficulty: z.enum(["easy", "medium", "hard", "expert"]).optional(),
        length: z.number().int().min(LENGTH_MIN).max(LENGTH_MAX).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }): Promise<QuizStartResult> => {
    const length = data.length ?? LENGTH_DEFAULT;
    const difficulty = data.difficulty ?? "medium";

    // Pull a random pool of facts (bigger than length so we can filter). A
    // cheap head count lets us start the window at a random offset, so each
    // quiz draws from a different slice of the library.
    const category = data.category && data.category !== "all" ? data.category : null;
    const poolSize = length * 6;
    let countQuery = context.supabase.from("facts").select("id", { count: "exact", head: true });
    if (category) countQuery = countQuery.eq("category", category);
    const { count } = await countQuery;
    const offset =
      count && count > poolSize ? Math.floor(Math.random() * (count - poolSize + 1)) : 0;
    let query = context.supabase
      .from("facts")
      .select("id, question, answer, category, fun_fact, code")
      .order("created_at", { ascending: true })
      .range(offset, offset + poolSize - 1);
    if (category) {
      query = query.eq("category", category);
    }
    const { data: pool, error } = await query;
    if (error) throw new Error(error.message);
    if (!pool || pool.length === 0) {
      throw new Error("No facts available for this category yet.");
    }
    const picked = shuffle(pool).slice(0, length);
    const factIds = picked.map((f) => f.id);

    // Look up existing cached questions
    const { data: cached } = await (await admin())
      .from("quiz_questions")
      .select("fact_id, correct_answer, distractors, explanation, difficulty, category")
      .in("fact_id", factIds);
    const cacheMap = new Map((cached ?? []).map((c) => [c.fact_id as string, c] as const));

    // Generate any missing (concurrently, capped).
    const missing = picked.filter((f) => !cacheMap.has(f.id));
    if (missing.length > 0) {
      const { generateWithCascade, hasAiProvider } = await import("@/lib/ai-cascade.server");
      const ai: AiClient | null = hasAiProvider()
        ? (prompt) => generateWithCascade(prompt, process.env.LOVABLE_API_KEY || undefined)
        : null;
      const results = await Promise.all(
        missing.map(async (f) => {
          const factDifficulty = inferDifficulty((f.answer ?? "").length);
          const gen = await generateDistractors(ai, f, factDifficulty);
          return { fact: f, factDifficulty, ...gen };
        }),
      );
      const rowsToInsert = results
        .map(({ fact, factDifficulty, answer, distractors, explanation }) => {
          const clean = sanitizeQuizRow({
            correct_answer: answer,
            distractors,
            explanation,
            difficulty: factDifficulty,
            fallbackAnswer: fact.answer ?? "",
          });
          if (!clean) return null;
          return {
            fact_id: fact.id,
            category: fact.category,
            difficulty: factDifficulty,
            correct_answer: clean.correct_answer,
            distractors: clean.distractors,
            explanation: clean.explanation,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      if (rowsToInsert.length > 0) {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        await supabaseAdmin.from("quiz_questions").upsert(rowsToInsert, { onConflict: "fact_id" });
        for (const r of rowsToInsert) {
          cacheMap.set(r.fact_id, r as never);
        }
      }
    }

    // Build public questions (shuffle choices, remember order per-question).
    const answerOrder: number[] = []; // 0..3 index of correct answer per question, in question order
    const questions: QuizQuestionPublic[] = [];
    for (const f of picked) {
      const q = cacheMap.get(f.id);
      if (!q) continue;
      const qDifficulty = (q.difficulty as Difficulty) ?? difficulty;
      // Re-validate cached rows so historical bad data can't break grading.
      const clean = sanitizeQuizRow({
        correct_answer: q.correct_answer,
        distractors: q.distractors,
        explanation: (q as { explanation?: unknown }).explanation,
        difficulty: qDifficulty,
        fallbackAnswer: f.answer ?? "",
      });
      if (!clean) continue;
      const choices = shuffle([clean.correct_answer, ...clean.distractors]);
      answerOrder.push(choices.indexOf(clean.correct_answer));
      questions.push({
        fact_id: f.id,
        category: f.category,
        difficulty: qDifficulty,
        question: f.question,
        choices,
        fun_fact: f.fun_fact,
        code: (f as { code?: string | null }).code ?? null,
      });
    }
    if (questions.length === 0) {
      throw new Error("No valid quiz questions could be prepared. Please try again.");
    }

    const finalFactIds = questions.map((q) => q.fact_id);
    const { data: session, error: sErr } = await (
      await admin()
    )
      .from("quiz_sessions")
      .insert({
        user_id: context.userId,
        category: data.category === "all" ? null : (data.category ?? null),
        difficulty,
        question_count: questions.length,
        fact_ids: finalFactIds,
        answer_order: answerOrder,
      })
      .select("id")
      .single();
    if (sErr) throw new Error(sErr.message);

    return {
      session_id: session.id as string,
      category: data.category ?? null,
      difficulty,
      question_count: questions.length,
      questions,
    };
  });

// ---------------- revealQuizQuestion ----------------

/**
 * Called when the player reveals a question's answers (the timer starts).
 * Records the time once, so the speed bonus is timed by the server.
 */
export const revealQuizQuestion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ session_id: z.string().uuid(), fact_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const db = await admin();
    const { data: session, error } = await db
      .from("quiz_sessions")
      .select("id, user_id, fact_ids, finished_at")
      .eq("id", data.session_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!session || session.user_id !== context.userId) throw new Error("Session not found.");
    if (session.finished_at || !(session.fact_ids ?? []).includes(data.fact_id)) {
      return { ok: false };
    }
    // First reveal wins: revealing again can't restart the clock.
    const { error: serveErr } = await untyped(db)
      .from("quiz_question_serves")
      .upsert(
        { session_id: session.id, fact_id: data.fact_id, served_at: new Date().toISOString() },
        { onConflict: "session_id,fact_id", ignoreDuplicates: true },
      );
    // Before the migration adds the table, timing falls back to the previous
    // answer or the quiz start (see submitAnswer).
    if (serveErr) console.warn("quiz reveal not recorded", serveErr.message);
    return { ok: true };
  });

// ---------------- submitAnswer ----------------

export const submitAnswer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        session_id: z.string().uuid(),
        fact_id: z.string().uuid(),
        // -1 = ran out of time (always wrong).
        picked_index: z.number().int().min(-1).max(3),
        // Ignored: time is measured on the server. Accepted for older clients.
        ms_taken: z.number().int().min(0).max(600_000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<AnswerResult> => {
    const db = await admin();
    const { data: session, error: sErr } = await db
      .from("quiz_sessions")
      .select(
        "id, user_id, difficulty, fact_ids, answer_order, correct_count, score, started_at, finished_at",
      )
      .eq("id", data.session_id)
      .maybeSingle();
    if (sErr) throw new Error(sErr.message);
    if (!session || session.user_id !== context.userId) {
      throw new Error("Session not found.");
    }
    const factIds = (session.fact_ids ?? []) as string[];
    const answerOrder = (session.answer_order ?? []) as number[];
    const idx = factIds.indexOf(data.fact_id);
    if (idx === -1) throw new Error("Fact not part of this session.");
    const correctIdx = answerOrder[idx];

    // Replays the stored result for a fact that was already answered (or a
    // finished session) without awarding anything again.
    const previousResult = async (): Promise<AnswerResult> => {
      const [{ data: prevAns }, { data: qrowPrev }, { data: statsPrev }] = await Promise.all([
        db
          .from("quiz_answers")
          .select("correct, points_awarded")
          .eq("session_id", session.id)
          .eq("fact_id", data.fact_id)
          .maybeSingle(),
        db
          .from("quiz_questions")
          .select("correct_answer, explanation")
          .eq("fact_id", data.fact_id)
          .maybeSingle(),
        db
          .from("quiz_stats")
          .select("current_streak, best_streak")
          .eq("user_id", context.userId)
          .maybeSingle(),
      ]);
      return {
        correct: prevAns?.correct ?? false,
        correct_index: correctIdx,
        correct_answer: (qrowPrev?.correct_answer as string) ?? "",
        explanation: (qrowPrev?.explanation as string) ?? null,
        points_awarded: prevAns?.points_awarded ?? 0,
        current_streak: statsPrev?.current_streak ?? 0,
        best_streak: statsPrev?.best_streak ?? 0,
      };
    };

    if (session.finished_at) return previousResult();

    const correct = data.picked_index >= 0 && data.picked_index === correctIdx;
    const nowMs = Date.now();

    const [{ data: qrow }, { data: serve }, { data: lastAnswer }] = await Promise.all([
      db
        .from("quiz_questions")
        .select("correct_answer, explanation, difficulty")
        .eq("fact_id", data.fact_id)
        .maybeSingle(),
      untyped(db)
        .from("quiz_question_serves")
        .select("served_at")
        .eq("session_id", session.id)
        .eq("fact_id", data.fact_id)
        .maybeSingle(),
      db
        .from("quiz_answers")
        .select("created_at")
        .eq("session_id", session.id)
        .order("created_at", { ascending: false })
        .limit(1),
    ]);

    // Compute points server-side: the question's own difficulty (the quiz's
    // chosen difficulty doesn't filter which facts are asked) and the time
    // measured here, never the browser's.
    const difficulty: Difficulty = isDifficulty(qrow?.difficulty) ? qrow.difficulty : "easy";
    const clampedMs = clampMs(
      serverMsTaken(
        nowMs,
        (serve as { served_at?: string } | null)?.served_at ?? null,
        lastAnswer?.[0]?.created_at ?? null,
        session.started_at,
      ),
    );
    const points = scoreAnswer(correct, clampedMs, difficulty);

    // Insert answer (unique on session+fact). A duplicate means this fact was
    // already answered — replay that result instead of scoring it again.
    const { error: ansErr } = await db.from("quiz_answers").insert({
      session_id: session.id,
      user_id: context.userId,
      fact_id: data.fact_id,
      picked_index: data.picked_index,
      correct,
      ms_taken: clampedMs,
      points_awarded: points,
    });
    if (ansErr) {
      if (ansErr.code === "23505" || ansErr.message.includes("duplicate")) return previousResult();
      throw new Error(ansErr.message);
    }

    // Update session running totals.
    await db
      .from("quiz_sessions")
      .update({
        correct_count: (session.correct_count ?? 0) + (correct ? 1 : 0),
        score: (session.score ?? 0) + points,
      })
      .eq("id", session.id);

    // Update streaks in quiz_stats
    const { data: prevStats } = await (await admin())
      .from("quiz_stats")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    const prevCurrent = prevStats?.current_streak ?? 0;
    const prevBest = prevStats?.best_streak ?? 0;
    const nextCurrent = correct ? prevCurrent + 1 : 0;
    const nextBest = Math.max(prevBest, nextCurrent);
    const nextFast = (prevStats?.fast_correct ?? 0) + (correct && clampedMs < 3000 ? 1 : 0);
    const cats = new Set<string>((prevStats?.categories_answered as string[]) ?? []);
    const catForFact = (
      await context.supabase.from("facts").select("category").eq("id", data.fact_id).maybeSingle()
    ).data?.category;
    if (catForFact) cats.add(catForFact);

    await (await admin()).from("quiz_stats").upsert(
      {
        user_id: context.userId,
        total_score: (prevStats?.total_score ?? 0) + points,
        best_score: prevStats?.best_score ?? 0,
        questions_answered: (prevStats?.questions_answered ?? 0) + 1,
        correct_answered: (prevStats?.correct_answered ?? 0) + (correct ? 1 : 0),
        current_streak: nextCurrent,
        best_streak: nextBest,
        fast_correct: nextFast,
        categories_answered: Array.from(cats),
        favorite_category:
          prevStats?.favorite_category ?? catForFact ?? prevStats?.favorite_category ?? null,
      },
      { onConflict: "user_id" },
    );

    return {
      correct,
      correct_index: correctIdx,
      correct_answer: (qrow?.correct_answer as string) ?? "",
      explanation: (qrow?.explanation as string) ?? null,
      points_awarded: points,
      current_streak: nextCurrent,
      best_streak: nextBest,
    };
  });

// ---------------- finishQuiz ----------------

export const finishQuiz = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ session_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<FinishResult> => {
    const db = await admin();
    const { data: session, error } = await db
      .from("quiz_sessions")
      .select("*")
      .eq("id", data.session_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!session || session.user_id !== context.userId) {
      throw new Error("Session not found.");
    }

    const questionCount = session.question_count ?? 0;

    if (session.finished_at) {
      // Already finished: report the stored result, award nothing.
      const storedScore = session.score ?? 0;
      const storedCorrect = session.correct_count ?? 0;
      const wasPerfect = questionCount > 0 && storedCorrect === questionCount;
      return {
        session_id: session.id,
        score: storedScore,
        correct_count: storedCorrect,
        question_count: questionCount,
        accuracy: Number(session.accuracy ?? 0),
        perfect: wasPerfect,
        bonus_points: wasPerfect ? storedScore - Math.round(storedScore / 1.5) : 0,
        xp_delta: storedScore,
        unlocked_achievements: [],
      };
    }

    // Score from the recorded answers, not from running totals.
    const { data: answers, error: aErr } = await db
      .from("quiz_answers")
      .select("correct, points_awarded")
      .eq("session_id", session.id);
    if (aErr) throw new Error(aErr.message);
    const correctCount = (answers ?? []).filter((a) => a.correct).length;
    const baseScore = (answers ?? []).reduce((sum, a) => sum + (a.points_awarded ?? 0), 0);
    const perfect = questionCount > 0 && correctCount === questionCount;
    const bonus = perfect ? Math.round(baseScore * 0.5) : 0;
    const finalScore = baseScore + bonus;
    const accuracy =
      questionCount > 0 ? Math.round((correctCount / questionCount) * 10000) / 100 : 0;

    // Mark finished only if nobody else has — the winner of this update is the
    // only call that awards points.
    const { data: claimed, error: fErr } = await db
      .from("quiz_sessions")
      .update({
        finished_at: new Date().toISOString(),
        score: finalScore,
        correct_count: correctCount,
        accuracy,
      })
      .eq("id", session.id)
      .is("finished_at", null)
      .select("id");
    if (fErr) throw new Error(fErr.message);
    if (!claimed || claimed.length === 0) {
      return {
        session_id: session.id,
        score: finalScore,
        correct_count: correctCount,
        question_count: questionCount,
        accuracy,
        perfect,
        bonus_points: bonus,
        xp_delta: finalScore,
        unlocked_achievements: [],
      };
    }

    // XP: award quiz score as XP into user_stats.total_points too.
    const { data: prevStats } = await (await admin())
      .from("quiz_stats")
      .select("total_score, best_score")
      .eq("user_id", context.userId)
      .maybeSingle();
    const nextBest = Math.max(prevStats?.best_score ?? 0, finalScore);
    if (bonus > 0 || nextBest !== (prevStats?.best_score ?? 0)) {
      await (await admin()).from("quiz_stats").upsert(
        {
          user_id: context.userId,
          total_score: (prevStats?.total_score ?? 0) + bonus,
          best_score: nextBest,
        },
        { onConflict: "user_id" },
      );
    }

    const awardedFinalScore = await awardAmountForUser(context, finalScore);
    if (awardedFinalScore > 0) await applyPoints(context.userId, awardedFinalScore);

    if (awardedFinalScore > 0) {
      await awardXp(context, "quiz", awardedFinalScore, session.category ?? null);
    }

    // Achievement checks (quiz-specific)
    const unlocked = await checkQuizAchievements(context);

    return {
      session_id: session.id,
      score: finalScore,
      correct_count: correctCount,
      question_count: questionCount,
      accuracy,
      perfect,
      bonus_points: bonus,
      xp_delta: finalScore,
      unlocked_achievements: unlocked,
    };
  });

// ---------------- Achievement checks ----------------

type AuthContext = {
  supabase: import("@supabase/supabase-js").SupabaseClient;
  userId: string;
};

async function checkQuizAchievements(context: AuthContext): Promise<string[]> {
  const { data: stats } = await (await admin())
    .from("quiz_stats")
    .select("*")
    .eq("user_id", context.userId)
    .maybeSingle();
  if (!stats) return [];

  const { data: finished } = await (await admin())
    .from("quiz_sessions")
    .select("correct_count, question_count")
    .eq("user_id", context.userId)
    .not("finished_at", "is", null);
  const sessionsCount = finished?.length ?? 0;
  // PostgREST can't compare two columns, so check for a perfect run here.
  const hasPerfect = (finished ?? []).some(
    (r) => r.question_count > 0 && r.correct_count === r.question_count,
  );

  const catsCount = ((stats.categories_answered as string[]) ?? []).length;

  const rules: Record<string, boolean> = {
    quiz_first: sessionsCount >= 1,
    quiz_streak_7: (stats.best_streak ?? 0) >= 7,
    quiz_100: (stats.questions_answered ?? 0) >= 100,
    quiz_master_explorer: catsCount >= 8,
    quiz_speed_genius: (stats.fast_correct ?? 0) >= 10,
    quiz_perfect: hasPerfect,
    quiz_1000: (stats.total_score ?? 0) >= 1000,
    quiz_5000: (stats.total_score ?? 0) >= 5000,
  };
  const candidates = Object.entries(rules)
    .filter(([, ok]) => ok)
    .map(([id]) => id);
  if (candidates.length === 0) return [];

  const { data: already } = await (await admin())
    .from("user_achievements")
    .select("achievement_id")
    .eq("user_id", context.userId)
    .in("achievement_id", candidates);
  const have = new Set((already ?? []).map((r) => r.achievement_id));
  const toInsert = candidates.filter((id) => !have.has(id));
  if (toInsert.length === 0) return [];
  await (await admin())
    .from("user_achievements")
    .insert(toInsert.map((id) => ({ user_id: context.userId, achievement_id: id })));
  return toInsert;
}

// ---------------- Stats & leaderboards ----------------

export type QuizStatsDTO = {
  total_score: number;
  best_score: number;
  questions_answered: number;
  correct_answered: number;
  accuracy: number;
  best_streak: number;
  current_streak: number;
  favorite_category: string | null;
  categories_answered: string[];
};

export const getMyQuizStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<QuizStatsDTO> => {
    const { data } = await (await admin())
      .from("quiz_stats")
      .select("*")
      .eq("user_id", context.userId)
      .maybeSingle();
    const questions = data?.questions_answered ?? 0;
    const correct = data?.correct_answered ?? 0;
    return {
      total_score: data?.total_score ?? 0,
      best_score: data?.best_score ?? 0,
      questions_answered: questions,
      correct_answered: correct,
      accuracy: questions > 0 ? Math.round((correct / questions) * 1000) / 10 : 0,
      best_streak: data?.best_streak ?? 0,
      current_streak: data?.current_streak ?? 0,
      favorite_category: (data?.favorite_category as string | null) ?? null,
      categories_answered: (data?.categories_answered as string[]) ?? [],
    };
  });

export const getGlobalLeaderboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ limit: z.number().int().min(1).max(100).optional() }).parse(input ?? {}),
  )
  .handler(async ({ data, context }): Promise<LeaderboardEntry[]> => {
    const { data: rows, error } = await context.supabase
      .from("leaderboard_global")
      .select("*")
      .limit(data.limit ?? 50);
    if (error) throw new Error(error.message);
    return (rows ?? []) as LeaderboardEntry[];
  });

export const getWeeklyLeaderboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ limit: z.number().int().min(1).max(100).optional() }).parse(input ?? {}),
  )
  .handler(async ({ data, context }): Promise<LeaderboardEntry[]> => {
    const { data: rows, error } = await context.supabase
      .from("leaderboard_weekly")
      .select("*")
      .limit(data.limit ?? 50);
    if (error) throw new Error(error.message);
    return (rows ?? []) as LeaderboardEntry[];
  });
