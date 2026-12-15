import { env } from '../config/env';
import { applyTaskPrefix } from './canonical-embed-text';

function padVector(emb: number[]): number[] {
  const dims = env.embeddingDims;
  const out = emb.slice(0, dims);
  while (out.length < dims) out.push(0);
  return out;
}

export async function embedTextWithTask(
  text: string,
  task: 'query' | 'document' | null = 'document'
): Promise<number[] | null> {
  const raw = text.trim().slice(0, 8000);
  if (!raw) return null;
  const input = applyTaskPrefix(raw, env.embeddingModel, task);
  try {
    const res = await fetch(`${env.ollamaBaseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: env.embeddingModel, prompt: input }),
    });
    if (!res.ok) {
      const alt = await fetch(`${env.ollamaBaseUrl}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: env.embeddingModel, input }),
      });
      if (!alt.ok) return null;
      const data = (await alt.json()) as { embeddings?: number[][]; embedding?: number[] };
      const vec = data.embeddings?.[0] || data.embedding;
      if (!Array.isArray(vec) || vec.length === 0) return null;
      return padVector(vec);
    }
    const data = (await res.json()) as { embedding?: number[] };
    if (!Array.isArray(data.embedding) || data.embedding.length === 0) return null;
    return padVector(data.embedding);
  } catch {
    return null;
  }
}

/** Batch embed with limited concurrency (Ollama). */
export async function embedTextsBatch(
  texts: string[],
  task: 'query' | 'document' | null = 'query',
  concurrency = 12
): Promise<(number[] | null)[]> {
  const results: (number[] | null)[] = new Array(texts.length).fill(null);
  let cursor = 0;
  async function worker() {
    while (cursor < texts.length) {
      const i = cursor++;
      results[i] = await embedTextWithTask(texts[i], task);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, texts.length)) }, () => worker())
  );
  return results;
}