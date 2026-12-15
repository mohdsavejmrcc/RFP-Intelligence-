import type { CapabilityStatus, CatalogModuleInput } from '../services/product.service';
import { slugifyKey } from '../services/product.service';

const STATUS_SET = new Set<CapabilityStatus>([
  'AVAILABLE',
  'PARTIALLY_AVAILABLE',
  'NOT_AVAILABLE',
  'PLANNED',
  'NEEDS_CLARIFICATION',
]);

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function normalizeStatus(raw?: string): CapabilityStatus {
  const value = String(raw || 'AVAILABLE')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
  return STATUS_SET.has(value as CapabilityStatus)
    ? (value as CapabilityStatus)
    : 'AVAILABLE';
}

export function parseCatalogJson(text: string): {
  productName?: string;
  modules: CatalogModuleInput[];
} {
  const parsed = JSON.parse(text) as {
    productName?: string;
    product_name?: string;
    modules?: CatalogModuleInput[];
  };
  if (!Array.isArray(parsed.modules)) {
    throw new Error('JSON must include a modules array');
  }
  return {
    productName: parsed.productName || parsed.product_name,
    modules: parsed.modules,
  };
}

/** CSV headers: module_key,module_name,capability_key,capability_name,description,status,limitations,tags */
export function parseCatalogCsv(text: string): {
  productName?: string;
  modules: CatalogModuleInput[];
} {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) throw new Error('CSV needs a header row and at least one data row');

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = (name: string, aliases: string[] = []) => {
    const names = [name, ...aliases];
    for (const n of names) {
      const i = headers.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };

  const iModuleKey = idx('module_key', ['modulekey', 'module']);
  const iModuleName = idx('module_name', ['modulename', 'module title']);
  const iCapKey = idx('capability_key', ['key', 'cap_key']);
  const iCapName = idx('capability_name', ['name', 'capability', 'title']);
  const iDesc = idx('description', ['desc']);
  const iStatus = idx('status');
  const iLimitations = idx('limitations', ['limitation']);
  const iTags = idx('tags', ['tag']);

  if (iModuleName < 0 || iCapName < 0 || iDesc < 0) {
    throw new Error(
      'CSV must include module_name, capability_name, and description columns'
    );
  }

  const moduleMap = new Map<string, CatalogModuleInput>();

  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const moduleName = cols[iModuleName] || 'General';
    const moduleKey = slugifyKey(cols[iModuleKey] || moduleName);
    const capName = cols[iCapName];
    const description = cols[iDesc];
    if (!capName || !description) continue;

    if (!moduleMap.has(moduleKey)) {
      moduleMap.set(moduleKey, {
        key: moduleKey,
        name: moduleName,
        capabilities: [],
      });
    }
    moduleMap.get(moduleKey)!.capabilities.push({
      key: slugifyKey(cols[iCapKey] || capName),
      name: capName,
      description,
      status: normalizeStatus(iStatus >= 0 ? cols[iStatus] : undefined),
      limitations:
        iLimitations >= 0
          ? cols[iLimitations]
              .split(/[;|]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
      tags:
        iTags >= 0
          ? cols[iTags]
              .split(/[;|]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
    });
  }

  const modules = [...moduleMap.values()];
  if (!modules.length) throw new Error('No valid capability rows found in CSV');
  return { modules };
}

export function detectAndParseCatalog(text: string, fileName?: string): {
  productName?: string;
  modules: CatalogModuleInput[];
  format: 'json' | 'csv';
} {
  const lower = (fileName || '').toLowerCase();
  const trimmed = text.trim();
  const looksJson = trimmed.startsWith('{') || trimmed.startsWith('[') || lower.endsWith('.json');
  if (looksJson) {
    const parsed = parseCatalogJson(
      trimmed.startsWith('[')
        ? JSON.stringify({ modules: [{ name: 'General', capabilities: JSON.parse(trimmed) }] })
        : trimmed
    );
    return { ...parsed, format: 'json' };
  }
  return { ...parseCatalogCsv(text), format: 'csv' };
}

export type ReviewIssue = {
  level: 'error' | 'warn' | 'ok';
  message: string;
};

export function buildCatalogReview(input: {
  capabilityCount: number;
  moduleCount: number;
  statusCounts: Record<string, number>;
  versionStatus?: string;
}): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  if (input.versionStatus !== 'draft') {
    issues.push({
      level: 'error',
      message: 'Select or clone a draft version before publishing changes.',
    });
  } else {
    issues.push({ level: 'ok', message: 'Working version is an editable draft.' });
  }

  if (input.capabilityCount === 0) {
    issues.push({
      level: 'error',
      message: 'Draft has no capabilities — add via Manual, Documents, or Import.',
    });
  } else if (input.capabilityCount < 5) {
    issues.push({
      level: 'warn',
      message: `Only ${input.capabilityCount} capabilities — thin catalogs produce weak RFP matches.`,
    });
  } else {
    issues.push({
      level: 'ok',
      message: `${input.capabilityCount} capabilities across ${input.moduleCount} modules.`,
    });
  }

  const unclear =
    (input.statusCounts.NEEDS_CLARIFICATION || 0) + (input.statusCounts.PLANNED || 0);
  if (unclear > 0) {
    issues.push({
      level: 'warn',
      message: `${unclear} capabilities are Planned/Needs clarification — expect more GREY RFP scores.`,
    });
  }

  const missing = input.statusCounts.NOT_AVAILABLE || 0;
  if (missing > 0) {
    issues.push({
      level: 'warn',
      message: `${missing} marked Not available — RFPs needing these will score RED.`,
    });
  }

  if (input.capabilityCount > 0 && (input.statusCounts.AVAILABLE || 0) === 0) {
    issues.push({
      level: 'error',
      message: 'No AVAILABLE capabilities — publishing will under-score almost every RFP.',
    });
  }

  return issues;
}
