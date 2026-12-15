// Neevcloud inference (OpenAI-compatible chat completions) — same configured endpoint as
// every AI feature in RMS. Menu-authoring helpers (description, ingredient suggestions, photo
// analysis) plus the profile bio summarizer. Config: NEEV_INFERENCE_BASE_URL / _MODEL / NEEV_API_KEY.

export function isAiConfigured(): boolean {
  return Boolean(process.env.NEEV_INFERENCE_BASE_URL && process.env.NEEV_INFERENCE_MODEL && process.env.NEEV_API_KEY);
}

type ChatContent = string | ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[];

async function chatCompletion(system: string, content: ChatContent, temperature = 0.4): Promise<string> {
  const baseUrl = process.env.NEEV_INFERENCE_BASE_URL;
  const model = process.env.NEEV_INFERENCE_MODEL;
  const apiKey = process.env.NEEV_API_KEY;
  if (!baseUrl || !model || !apiKey) {
    throw new Error("AI isn't configured (NEEV_INFERENCE_BASE_URL / NEEV_INFERENCE_MODEL / NEEV_API_KEY).");
  }

  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages: [{ role: "system", content: system }, { role: "user", content }], temperature }),
  });
  if (!res.ok) {
    console.error(`Neevcloud inference request failed (${res.status}):`, await res.text().catch(() => ""));
    throw new Error(`Neevcloud inference request failed (${res.status}).`);
  }

  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = body.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Neevcloud inference returned no content.");
  return text;
}

function parseJsonReply(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, ""));
  } catch {
    return null;
  }
}

/** Shared by the ingredient suggester and the photo analyzer — maps AI-named ingredients back to
 * this tenant's own inventory rows, dropping anything that isn't an exact (case-insensitive)
 * match, since neither feature is allowed to invent a new ingredient. */
function matchIngredients(rows: unknown, available: { id: string; name: string; unit: string }[]): { ingredientId: string; quantity: number }[] {
  if (!Array.isArray(rows)) return [];
  const byName = new Map(available.map((i) => [i.name.toLowerCase(), i]));
  const out: { ingredientId: string; quantity: number }[] = [];
  for (const row of rows) {
    const r = row as Record<string, unknown>;
    const match = typeof r?.name === "string" ? byName.get(r.name.toLowerCase()) : undefined;
    if (!match) continue;
    const quantity = Number(r?.quantity);
    out.push({ ingredientId: match.id, quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1 });
  }
  return out;
}

/** Turns a dish name (+ optional rough notes) into one or two short, appetizing sentences for the public menu. */
export async function summarizeMenuDescription(name: string, notes: string): Promise<string> {
  const text = await chatCompletion(
    "You write short, appetizing menu descriptions for a restaurant's online menu. Reply with ONLY the description: one or two sentences, plain text, no markdown, no quotes, no emoji, no preamble. Never invent ingredients or claims (spicy, gluten-free, vegan, etc.) that aren't in the notes.",
    `Dish name: ${name}\nNotes: ${notes || "(none — write from the name alone)"}`,
  );
  return text.trim();
}

/** Picks likely ingredients for a dish, ONLY from the tenant's own ingredient list — never invents a new one. */
export async function suggestMenuIngredients(
  name: string,
  description: string,
  available: { id: string; name: string; unit: string }[],
): Promise<{ ingredientId: string; quantity: number }[]> {
  if (available.length === 0) return [];
  const list = available.map((i) => `- ${i.name} (unit: ${i.unit})`).join("\n");
  const text = await chatCompletion(
    `You pick which ingredients a dish likely uses, ONLY from this restaurant's own ingredient list — never invent one that isn't on it:\n${list}\n\nReply with ONLY a JSON array, no prose, no markdown fences: [{"name": "<exact name from the list>", "quantity": <number>}]. Quantities are a rough amount for a single serving, in that ingredient's own unit. Omit anything that clearly isn't used. If nothing on the list applies, reply [].`,
    `Dish: ${name}\nDescription: ${description || "(none)"}`,
    0.2,
  );
  return matchIngredients(parseJsonReply(text), available);
}

/** Looks at a photo of a dish and drafts a name, a short menu description, and likely
 * ingredients — ONLY from this tenant's own ingredient list, same rule as suggestMenuIngredients.
 * Needs a vision-capable NEEV_INFERENCE_MODEL; if the configured model can't take an image, the
 * request fails with Neevcloud's own error, surfaced as-is rather than guessed at. */
export async function analyzeMenuPhoto(
  imageBase64: string,
  mediaType: string,
  available: { id: string; name: string; unit: string }[],
): Promise<{ name: string; description: string; ingredients: { ingredientId: string; quantity: number }[] }> {
  const ingredientList = available.length > 0 ? available.map((i) => `- ${i.name} (unit: ${i.unit})`).join("\n") : "(none in inventory yet)";
  const text = await chatCompletion(
    `You look at a photo of a restaurant dish and draft menu copy for it. Reply with ONLY a JSON object, no prose, no markdown fences:\n{"name": "<short dish name>", "description": "<one or two appetizing sentences, plain text>", "ingredients": [{"name": "<exact name from the list below>", "quantity": <number>}]}\n\nPick ingredients ONLY from this restaurant's own ingredient list — never invent one that isn't on it, and leave the array empty if none clearly apply:\n${ingredientList}`,
    [
      { type: "text", text: "What dish is this? Draft its menu name, description and likely ingredients." },
      { type: "image_url", image_url: { url: `data:${mediaType};base64,${imageBase64}` } },
    ],
    0.3,
  );

  const parsed = parseJsonReply(text) as Record<string, unknown> | null;
  const name = typeof parsed?.name === "string" ? parsed.name.trim() : "";
  const description = typeof parsed?.description === "string" ? parsed.description.trim() : "";
  if (!name && !description) throw new Error("Couldn't recognize a dish in that photo.");
  return { name, description, ingredients: matchIngredients(parsed?.ingredients, available) };
}

export const BIO_MAX_CHARS = 1000;

/** Turns a few words or a long paragraph into a first-person profile bio under `maxChars`. */
export async function summarizeBio(text: string, maxChars = BIO_MAX_CHARS): Promise<string> {
  const summary = await chatCompletion(
    `Turn the user's input into a short "About" bio, under ${maxChars} characters, for a restaurant/cafe staff profile. ` +
      "If it's already a few full sentences, condense it. If it's just a few words or notes, expand them into natural, " +
      "well-written sentences. Either way, use only the facts the user actually gave — never invent details, numbers or " +
      "achievements they didn't mention. Write in first person. Plain text only, no quotes, no markdown.",
    text,
  );
  return summary.length > maxChars ? summary.slice(0, maxChars).trim() : summary;
}

// ── Dashboard insights ──────────────────────────────────────────────────────────────────────

export interface Insight {
  tone: 'opportunity' | 'risk' | 'info';
  title: string;
  body: string;
}

/** 2-3 short call-outs grounded only in the numbers-only `dataSummary` (never raw rows, so no
 * customer names reach the model). Output is parsed strictly; anything malformed is dropped. */
export async function generateInsights(dataSummary: string): Promise<Insight[]> {
  const raw = await chatCompletion(
    'You are a restaurant operations analyst. Given today\'s real numbers for one restaurant, write at most 3 short, ' +
      'specific, actionable insights a busy owner can act on right now. Use ONLY the numbers given — never invent an ' +
      'item, number, or trend not present in the data. If there is genuinely nothing notable, return fewer insights ' +
      'or an empty list rather than inventing one. Reply with ONLY a JSON array, no markdown fences, no prose, shaped ' +
      'exactly like: [{"tone":"opportunity"|"risk"|"info","title":"short title, 6 words max","body":"one sentence, specific, with the real number"}]',
    dataSummary,
    0.3,
  );
  const parsed = parseJsonReply(raw);
  if (!Array.isArray(parsed)) return [];
  const TONES = new Set(['opportunity', 'risk', 'info']);
  return parsed
    .filter(
      (item): item is Insight =>
        typeof item === 'object' &&
        item !== null &&
        TONES.has((item as Record<string, unknown>).tone as string) &&
        typeof (item as Record<string, unknown>).title === 'string' &&
        typeof (item as Record<string, unknown>).body === 'string',
    )
    .slice(0, 3);
}
