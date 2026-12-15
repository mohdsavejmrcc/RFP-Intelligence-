/**
 * Canonical embed strings — keep aligned with ai-service/app/product_matching.py
 * (_capability_embed_text, _requirement_text / cross-match single query).
 */

const FR_PREFIX = /^FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—]?\s*/i;

const NOMIC_PREFIX = { query: 'search_query: ', document: 'search_document: ' } as const;

export function applyTaskPrefix(
  text: string,
  embeddingModel: string,
  task: 'query' | 'document' | null
): string {
  if (!task || !embeddingModel.toLowerCase().includes('nomic')) return text;
  const prefix = NOMIC_PREFIX[task];
  if (!prefix || text.startsWith(prefix)) return text;
  return prefix + text;
}

export function capabilityEmbedText(input: {
  name?: string;
  description?: string;
  functionalSpecs?: string;
  technicalSpecs?: string;
  moduleName?: string;
  status?: string;
}): string {
  let name = (input.name || '').trim();
  name = name.replace(FR_PREFIX, '').trim();
  const desc = (input.description || '').trim();
  const module = (input.moduleName || '').trim();
  const parts: string[] = [];
  parts.push(module ? `${module}: ${name}` : name);
  if (desc && !name.toLowerCase().includes(desc.toLowerCase())) {
    parts.push(desc);
  }
  for (const field of [input.functionalSpecs, input.technicalSpecs]) {
    const val = (field || '').trim();
    if (val && !val.toLowerCase().startsWith('source requirement')) {
      parts.push(val);
    }
  }
  return parts.filter(Boolean).join('. ').trim().slice(0, 4000);
}

export function requirementEmbedText(input: {
  title?: string;
  description?: string;
  originalClause?: string;
  normalizedText?: string;
  interpretation?: string;
  category?: string;
}): string {
  const pick = (...vals: (string | undefined)[]) => {
    for (const v of vals) {
      if (v?.trim()) return v.trim();
    }
    return '';
  };
  const parts = [
    pick(input.title),
    pick(input.interpretation, input.normalizedText),
    pick(input.description, input.originalClause),
    pick(input.category),
  ].filter(Boolean);
  return parts.join(' ').trim().slice(0, 4000);
}