import crypto from 'crypto';
import { Types } from 'mongoose';
import { Conversation, Message } from '../models';
import { ApiError } from '../utils/ApiError';
import { AuthUser } from '../types/express';
import { env } from '../config/env';
import { getAiConfig } from './admin.service';
import { writeAuditLog } from './audit.service';
import { Request } from 'express';

function normalizeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function hashText(text: string) {
  return crypto.createHash('sha1').update(normalizeExcerpt(text)).digest('hex').slice(0, 16);
}

function dedupeCitations(
  items: Array<{
    documentId: string;
    documentName: string;
    pageNumber?: number;
    sectionTitle?: string;
    excerpt: string;
    score?: number;
    chunkId?: string;
  }>
) {
  const seen = new Set<string>();
  const result: typeof items = [];
  for (const item of items) {
    const excerptKey = hashText(item.excerpt.slice(0, 240));
    const softKey = normalizeExcerpt(item.excerpt).slice(0, 160);
    if (seen.has(excerptKey) || seen.has(softKey)) continue;
    if (item.chunkId && seen.has(item.chunkId)) continue;
    seen.add(excerptKey);
    seen.add(softKey);
    if (item.chunkId) seen.add(item.chunkId);
    result.push(item);
  }
  return result;
}

function buildSourcesFromCitations(
  citations: Array<{
    documentId: string;
    documentName: string;
    pageNumber?: number;
    sectionTitle?: string;
  }>
) {
  const map = new Map<
    string,
    {
      documentId?: string;
      documentName: string;
      pageNumber?: number;
      section?: string;
    }
  >();
  for (const c of citations) {
    const key = c.documentId || c.documentName;
    if (!map.has(key)) {
      map.set(key, {
        documentId: c.documentId || undefined,
        documentName: c.documentName,
        pageNumber: c.pageNumber,
        section: c.sectionTitle,
      });
    }
  }
  return Array.from(map.values());
}

function requireWorkspace(user: AuthUser): string {
  const workspaceId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!workspaceId) throw ApiError.badRequest('No active workspace assigned');
  return workspaceId;
}

const SUGGESTED_QUESTIONS = [
  'What security certifications do we currently have?',
  'Do we have experience in cloud migration?',
  'What is our disaster recovery policy?',
  'Do we have ISO 27001 certification documented?',
  'What infrastructure capabilities do we currently provide?',
  'Which documents mention data encryption?',
];

export function getSuggestedQuestions() {
  return SUGGESTED_QUESTIONS;
}

function mapConversation(c: InstanceType<typeof Conversation>) {
  return {
    id: c._id.toString(),
    title: c.title,
    status: c.status,
    isPinned: c.isPinned,
    isArchived: c.isArchived,
    conversationType: c.conversationType,
    selectedRfpId: c.selectedRfpId?.toString(),
    selectedRequirementId: c.selectedRequirementId?.toString(),
    knowledgeScope: c.knowledgeScope,
    lastMessagePreview: c.lastMessagePreview,
    lastMessageAt: c.lastMessageAt,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export async function listConversations(
  user: AuthUser,
  query: {
    limit?: number;
    page?: number;
    archived?: string;
    pinned?: string;
    search?: string;
    conversationType?: string;
  } = {}
) {
  const workspaceId = requireWorkspace(user);
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(50, Math.max(1, query.limit ?? 30));
  const filter: Record<string, unknown> = {
    workspaceId,
    userId: user.id,
    isDeleted: false,
    isArchived: query.archived === 'true',
  };
  if (query.pinned === 'true') filter.isPinned = true;
  if (query.conversationType) filter.conversationType = query.conversationType;
  if (query.search) {
    filter.$or = [
      { title: { $regex: query.search, $options: 'i' } },
      { lastMessagePreview: { $regex: query.search, $options: 'i' } },
    ];
  }

  const [items, total] = await Promise.all([
    Conversation.find(filter)
      .sort({ isPinned: -1, lastMessageAt: -1, updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Conversation.countDocuments(filter),
  ]);

  return {
    items: items.map(mapConversation),
    page,
    limit,
    total,
  };
}

export async function searchConversations(
  user: AuthUser,
  q: string,
  page = 1,
  limit = 20
) {
  return listConversations(user, { search: q, page, limit, archived: 'false' });
}

export async function createConversation(
  user: AuthUser,
  input?: {
    title?: string;
    selectedRfpId?: string;
    selectedRequirementId?: string;
    knowledgeScope?: {
      mode?: 'all' | 'documents' | 'folder' | 'category' | 'rfp' | 'requirement';
      documentIds?: string[];
      folderId?: string;
      category?: string;
    };
  }
) {
  const workspaceId = requireWorkspace(user);
  const conversation = await Conversation.create({
    workspaceId,
    userId: user.id,
    title: input?.title?.trim() || 'New conversation',
    selectedRfpId: input?.selectedRfpId
      ? new Types.ObjectId(input.selectedRfpId)
      : undefined,
    selectedRequirementId: input?.selectedRequirementId
      ? new Types.ObjectId(input.selectedRequirementId)
      : undefined,
    knowledgeScope: {
      mode: input?.knowledgeScope?.mode || 'all',
      documentIds: input?.knowledgeScope?.documentIds || [],
      folderId: input?.knowledgeScope?.folderId,
      category: input?.knowledgeScope?.category,
    },
    conversationType: input?.selectedRequirementId
      ? 'requirement_analysis'
      : input?.selectedRfpId
        ? 'rfp_analysis'
        : 'general_knowledge',
  });
  return mapConversation(conversation);
}

export async function renameConversation(
  user: AuthUser,
  id: string,
  title: string
) {
  const workspaceId = requireWorkspace(user);
  const conversation = await Conversation.findOne({
    _id: id,
    workspaceId,
    userId: user.id,
    isDeleted: false,
  });
  if (!conversation) throw ApiError.notFound('Conversation not found');
  conversation.title = title.trim() || conversation.title;
  await conversation.save();
  return mapConversation(conversation);
}

export async function updateConversation(
  user: AuthUser,
  id: string,
  input: {
    title?: string;
    isPinned?: boolean;
    isArchived?: boolean;
    selectedRfpId?: string | null;
    selectedRequirementId?: string | null;
    knowledgeScope?: {
      mode?: 'all' | 'documents' | 'folder' | 'category' | 'rfp' | 'requirement';
      documentIds?: string[];
      folderId?: string;
      category?: string;
    };
  }
) {
  const workspaceId = requireWorkspace(user);
  const conversation = await Conversation.findOne({
    _id: id,
    workspaceId,
    userId: user.id,
    isDeleted: false,
  });
  if (!conversation) throw ApiError.notFound('Conversation not found');

  if (input.title !== undefined) conversation.title = input.title.trim();
  if (input.isPinned !== undefined) conversation.isPinned = input.isPinned;
  if (input.isArchived !== undefined) {
    conversation.isArchived = input.isArchived;
    conversation.status = input.isArchived ? 'archived' : 'active';
  }
  if (input.selectedRfpId !== undefined) {
    conversation.selectedRfpId = input.selectedRfpId
      ? new Types.ObjectId(input.selectedRfpId)
      : undefined;
    conversation.conversationType = input.selectedRfpId
      ? 'rfp_analysis'
      : 'general_knowledge';
  }
  if (input.selectedRequirementId !== undefined) {
    conversation.selectedRequirementId = input.selectedRequirementId
      ? new Types.ObjectId(input.selectedRequirementId)
      : undefined;
    if (input.selectedRequirementId) {
      conversation.conversationType = 'requirement_analysis';
    }
  }
  if (input.knowledgeScope) {
    conversation.knowledgeScope = {
      mode: input.knowledgeScope.mode || conversation.knowledgeScope?.mode || 'all',
      documentIds:
        input.knowledgeScope.documentIds ||
        conversation.knowledgeScope?.documentIds ||
        [],
      folderId: input.knowledgeScope.folderId,
      category: input.knowledgeScope.category,
    };
  }

  await conversation.save();
  return mapConversation(conversation);
}

export async function deleteConversation(user: AuthUser, id: string) {
  const workspaceId = requireWorkspace(user);
  const conversation = await Conversation.findOne({
    _id: id,
    workspaceId,
    userId: user.id,
    isDeleted: false,
  });
  if (!conversation) throw ApiError.notFound('Conversation not found');
  conversation.isDeleted = true;
  await conversation.save();
}

export async function getConversation(user: AuthUser, id: string) {
  const workspaceId = requireWorkspace(user);
  const conversation = await Conversation.findOne({
    _id: id,
    workspaceId,
    userId: user.id,
    isDeleted: false,
  });
  if (!conversation) throw ApiError.notFound('Conversation not found');

  const messages = await Message.find({ conversationId: id }).sort({
    createdAt: 1,
  });

  return {
    conversation: mapConversation(conversation),
    messages: messages.map((m) => ({
      id: m._id.toString(),
      role: m.role,
      content: m.content,
      citations: m.citations,
      structuredResponse: m.structuredResponse,
      confidence: m.confidence,
      evidenceFound: m.evidenceFound,
      model: m.modelUsed,
      createdAt: m.createdAt,
    })),
  };
}

export async function askQuestion(
  user: AuthUser,
  input: {
    conversationId?: string;
    question: string;
    selectedRfpId?: string;
    selectedRequirementId?: string;
    knowledgeScope?: {
      mode?: 'all' | 'documents' | 'folder' | 'category' | 'rfp' | 'requirement';
      documentIds?: string[];
      category?: string;
    };
  },
  req?: Request
) {
  const workspaceId = requireWorkspace(user);
  const question = input.question.trim();
  if (!question) throw ApiError.badRequest('Question is required');

  let conversation = input.conversationId
    ? await Conversation.findOne({
        _id: input.conversationId,
        workspaceId,
        userId: user.id,
        isDeleted: false,
      })
    : null;

  if (!conversation) {
    conversation = await Conversation.create({
      workspaceId,
      userId: user.id,
      title: question.slice(0, 80),
      selectedRfpId: input.selectedRfpId
        ? new Types.ObjectId(input.selectedRfpId)
        : undefined,
      selectedRequirementId: input.selectedRequirementId
        ? new Types.ObjectId(input.selectedRequirementId)
        : undefined,
      knowledgeScope: {
        mode: input.knowledgeScope?.mode || 'all',
        documentIds: input.knowledgeScope?.documentIds || [],
        category: input.knowledgeScope?.category,
      },
      conversationType: input.selectedRequirementId
        ? 'requirement_analysis'
        : input.selectedRfpId
          ? 'rfp_analysis'
          : 'general_knowledge',
    });
  } else if (conversation.title === 'New conversation') {
    conversation.title = question.slice(0, 80);
  }

  if (input.selectedRfpId) {
    conversation.selectedRfpId = new Types.ObjectId(input.selectedRfpId);
    conversation.conversationType = 'rfp_analysis';
  }
  if (input.selectedRequirementId) {
    conversation.selectedRequirementId = new Types.ObjectId(
      input.selectedRequirementId
    );
    conversation.conversationType = 'requirement_analysis';
  }

  let contextualQuestion = question;
  if (conversation.selectedRequirementId) {
    const { RfpRequirement } = await import('../models');
    const reqDoc = await RfpRequirement.findById(conversation.selectedRequirementId);
    if (reqDoc) {
      contextualQuestion = `${question}\n\nFocus on this RFP requirement: ${reqDoc.title}. Description: ${reqDoc.description}. Current assessment: ${reqDoc.complianceStatus} (${reqDoc.compliancePercentage}%).`;
    }
  } else if (conversation.selectedRfpId) {
    const { Rfp } = await import('../models');
    const rfp = await Rfp.findById(conversation.selectedRfpId);
    if (rfp) {
      contextualQuestion = `${question}\n\nContext RFP: ${rfp.title}. Overall compliance: ${rfp.overallCompliance ?? 'n/a'}%. Requirements: ${rfp.requirementCount}.`;
    }
  }

  await Message.create({
    conversationId: conversation._id,
    workspaceId,
    role: 'user',
    content: question,
  });

  // RFP compliance questions should use assessment records, not only doc RAG
  const complianceAnswer = await tryAnswerRfpCompliance(
    user,
    question,
    conversation.selectedRfpId?.toString()
  );
  if (complianceAnswer) {
    return persistAssistantMessage({
      conversation,
      workspaceId,
      userId: user.id,
      question,
      content: complianceAnswer.content,
      citations: complianceAnswer.citations,
      structuredResponse: complianceAnswer.structuredResponse,
      confidence: complianceAnswer.confidence,
      evidenceFound: true,
      modelUsed: 'rfp-assessment',
      req,
    });
  }

  const config = await getAiConfig();
  const scope = input.knowledgeScope || conversation.knowledgeScope;
  const documentIds =
    scope?.mode === 'documents' && scope.documentIds?.length
      ? scope.documentIds
      : undefined;

  const response = await fetch(`${env.aiServiceUrl}/v1/rag/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: contextualQuestion,
      workspace_id: workspaceId,
      top_k: config.topK,
      similarity_threshold: null,
      document_ids: documentIds,
      ollama_base_url: config.ollamaBaseUrl,
      llm_model: config.llmModel,
      embedding_model: config.embeddingModel,
      qdrant_url: env.qdrantUrl,
      qdrant_collection: env.qdrantCollection,
      temperature: config.temperature,
      max_tokens: config.maxTokens,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw ApiError.internal(`RAG answer failed: ${errText}`);
  }

  const data = (await response.json()) as {
    summary?: string;
    answer?: string;
    markdown?: string;
    sections?: Array<{ heading?: string; content?: string; type?: string }>;
    gaps?: string[];
    follow_up_questions?: string[];
    confidence?: 'high' | 'medium' | 'low' | 'none';
    evidence_found?: boolean;
    evidence?: Array<{
      id?: string;
      document_id?: string;
      document_name?: string;
      page_number?: number;
      section?: string;
      excerpt?: string;
      chunk_id?: string;
      score?: number;
    }>;
    sources?: Array<{
      document_id?: string;
      document_name?: string;
      page_number?: number;
      section?: string;
    }>;
    contexts?: Array<{
      document_id?: string;
      document_name?: string;
      page_number?: number;
      section_title?: string;
      chunk_id?: string;
      text?: string;
      score?: number;
    }>;
  };

  const evidenceItems =
    data.evidence?.length
      ? data.evidence
      : (data.contexts || []).map((ctx) => ({
          document_id: ctx.document_id,
          document_name: ctx.document_name,
          page_number: ctx.page_number,
          section: ctx.section_title,
          excerpt: ctx.text,
          chunk_id: ctx.chunk_id,
          score: ctx.score,
        }));

  function cleanText(raw: string) {
    return raw
      .replace(/^\uFEFF/, '')
      .split('\n')
      .filter((line) => !/^#{1,6}\s/.test(line.trim()))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const citations = dedupeCitations(
    evidenceItems.map((ctx) => ({
      documentId: ctx.document_id || '',
      documentName: ctx.document_name || 'Unknown',
      pageNumber: ctx.page_number,
      sectionTitle: (ctx.section || '').replace(/^#+\s*/, '').trim() || undefined,
      excerpt: cleanText(ctx.excerpt || '').slice(0, 500),
      score: ctx.score,
      chunkId: ctx.chunk_id,
    }))
  ).filter((c) => c.excerpt);

  const sectionSeen = new Set<string>();
  let sections = (data.sections || [])
    .map((s) => ({
      heading: (s.heading || 'Finding').replace(/^#+\s*/, '').trim(),
      content: cleanText(s.content || ''),
      type: s.type || 'finding',
    }))
    .filter((s) => s.content)
    .filter((s) => {
      const key = hashText(`${s.heading}|${s.content}`);
      if (sectionSeen.has(key)) return false;
      sectionSeen.add(key);
      return true;
    });

  // If model/fallback produced only one generic section, split top citation by ## headings
  if (sections.length <= 1 && citations[0]?.excerpt.includes('\n')) {
    const parts = citations[0].excerpt.split(/\n(?=##\s)/);
    if (parts.length > 1) {
      const derived = parts
        .map((part) => {
          const lines = part.trim().split('\n');
          const heading = lines[0]?.replace(/^#+\s*/, '').trim() || 'Finding';
          const content = cleanText(lines.slice(1).join('\n'));
          return { heading, content, type: 'finding' };
        })
        .filter((s) => s.content);
      if (derived.length > 1) sections = derived;
    }
  }

  const summary =
    cleanText(data.summary || data.answer || '') ||
    (citations.length
      ? 'Based on the indexed organizational documents, relevant evidence was identified.'
      : 'No supporting evidence was found in the selected knowledge sources.');

  // Always rebuild markdown from cleaned structured fields — never reuse dirty AI markdown
  const content = [
    summary,
    ...(sections.length
      ? [
          '## Key Findings',
          ...sections.map((s, i) => `### ${i + 1}. ${s.heading}\n\n${s.content}`),
        ]
      : []),
  ].join('\n\n');

  const gaps = (data.gaps || []).map((g) => String(g).trim()).filter(Boolean);
  const followUpQuestions = (data.follow_up_questions || [])
    .map((q) => String(q).trim())
    .filter(Boolean)
    .slice(0, 4);

  // Always derive sources from deduped citations (ignore AI source list duplicates)
  const sources = buildSourcesFromCitations(citations);

  const structuredResponse = {
    summary,
    sections,
    gaps,
    followUpQuestions,
    sources,
  };

  return persistAssistantMessage({
    conversation,
    workspaceId,
    userId: user.id,
    question,
    content,
    citations,
    structuredResponse,
    confidence: data.confidence || (citations.length ? 'medium' : 'none'),
    evidenceFound: Boolean(data.evidence_found ?? citations.length > 0),
    modelUsed: config.llmModel,
    req,
  });
}

function isRfpComplianceQuestion(question: string) {
  const q = question.toLowerCase();
  const asksCompliance =
    q.includes('compliance') ||
    q.includes('compliant') ||
    q.includes('gap analysis') ||
    (q.includes('rfp') &&
      (q.includes('status') ||
        q.includes('analys') ||
        q.includes('assess') ||
        q.includes('score') ||
        q.includes('ready')));
  return asksCompliance;
}

function cleanRfpLabel(value?: string, fallback = 'Untitled RFP') {
  if (!value) return fallback;
  let cleaned = value
    .replace(/^\uFEFF/, '')
    .replace(/\[Page\s*\d+\]\s*/gi, ' ')
    .replace(/#+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Prefer a real document title if present in noisy extraction text
  const titled = cleaned.match(
    /\b([A-Z][^.]{8,80}?\bRFP)\b/
  );
  if (titled?.[1]) cleaned = titled[1].trim();

  if (!cleaned || /^page\s*\d+$/i.test(cleaned)) return fallback;
  return cleaned.slice(0, 120);
}

function cleanRequirementTitle(value?: string) {
  if (!value) return 'Untitled requirement';
  let cleaned = value
    .replace(/^\uFEFF/, '')
    .replace(/\[Page\s*\d+\]\s*/gi, ' ')
    .replace(/#+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Drop noisy preamble like "Issuing Organization: ..."
  cleaned = cleaned
    .replace(/\bIssuing Organization:.*?(?=\bThe\b|$)/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > 100) cleaned = `${cleaned.slice(0, 97).trim()}…`;
  return cleaned || 'Untitled requirement';
}

async function tryAnswerRfpCompliance(
  user: AuthUser,
  question: string,
  selectedRfpId?: string
) {
  if (!isRfpComplianceQuestion(question)) return null;

  const { listRfps, getRfpSummary } = await import('./rfp.service');
  let rfpId = selectedRfpId;
  if (!rfpId) {
    const listed = await listRfps(user, { page: 1, limit: 20 });
    const analysed = listed.items.find(
      (r) =>
        r.overallCompliance != null ||
        r.status === 'Analysed' ||
        (r.requirementCount || 0) > 0
    );
    rfpId = analysed?.id || listed.items[0]?.id;
  }
  if (!rfpId) return null;

  try {
    const summary = await getRfpSummary(user, rfpId);
    const overall = summary.overallCompliance;
    const dist = summary.distribution;
    const total =
      (dist.green || 0) + (dist.orange || 0) + (dist.red || 0) ||
      summary.rfp.requirementCount ||
      0;
    const prettyFile = (summary.rfp.originalName || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    const rawTitle = summary.rfp.title || '';
    const rfpTitle = cleanRfpLabel(
      /^\[?page\s*\d+\]?$/i.test(rawTitle.trim()) || !rawTitle.trim()
        ? prettyFile || rawTitle
        : rawTitle,
      prettyFile || 'Current RFP'
    );

    const highRiskTitles = (summary.highRisk || [])
      .slice(0, 5)
      .map((r) => cleanRequirementTitle(r.title))
      .filter(Boolean);

    const summaryText = `${rfpTitle} is assessed at ${
      overall ?? 'n/a'
    }% overall compliance across ${total} requirements.`;

    const gaps: string[] = [];
    if (dist.red > 0) {
      gaps.push(
        `${dist.red} requirement(s) currently have no supporting evidence or are non-compliant.`
      );
    }
    if (dist.orange > 0) {
      gaps.push(
        `${dist.orange} requirement(s) are only partially compliant and need stronger evidence.`
      );
    }

    const content = [
      summaryText,
      '',
      '## Requirement distribution',
      `- Fully covered: ${dist.green}`,
      `- Partially covered: ${dist.orange}`,
      `- RED (no evidence / non-compliant): ${dist.red}`,
      ...(highRiskTitles.length
        ? [
            '',
            '## High-risk gaps',
            ...highRiskTitles.map((t) => `- ${t}`),
          ]
        : []),
      ...(gaps.length
        ? ['', '## Information Requiring Verification', ...gaps.map((g) => `- ${g}`)]
        : []),
    ].join('\n');

    return {
      content,
      citations: [] as Array<{
        documentId: string;
        documentName: string;
        pageNumber?: number;
        sectionTitle?: string;
        excerpt: string;
        score?: number;
        chunkId?: string;
      }>,
      structuredResponse: {
        summary: summaryText,
        sections: [],
        gaps,
        followUpQuestions: [
          'Which requirements are RED with no evidence?',
          'Show missing certifications for this RFP.',
          'What actions would improve overall compliance?',
        ],
        sources: [
          {
            documentId: summary.rfp.id,
            documentName: rfpTitle,
            section: 'Compliance assessment',
          },
        ],
        compliance: {
          rfpTitle,
          overallCompliance: overall,
          totalRequirements: total,
          green: dist.green || 0,
          orange: dist.orange || 0,
          red: dist.red || 0,
          highRiskTitles,
        },
      },
      confidence: 'high' as const,
    };
  } catch {
    return null;
  }
}

async function persistAssistantMessage(input: {
  conversation: InstanceType<typeof Conversation>;
  workspaceId: string;
  userId: string;
  question: string;
  content: string;
  citations: Array<{
    documentId: string;
    documentName: string;
    pageNumber?: number;
    sectionTitle?: string;
    excerpt: string;
    score?: number;
    chunkId?: string;
  }>;
  structuredResponse: {
    summary: string;
    sections: Array<{ heading: string; content: string; type?: string }>;
    gaps: string[];
    followUpQuestions: string[];
    sources: Array<{
      documentId?: string;
      documentName: string;
      pageNumber?: number;
      section?: string;
    }>;
    compliance?: {
      rfpTitle: string;
      overallCompliance: number | null;
      totalRequirements: number;
      green: number;
      orange: number;
      red: number;
      highRiskTitles?: string[];
    };
  };
  confidence: string;
  evidenceFound: boolean;
  modelUsed: string;
  req?: Request;
}) {
  const requestId = crypto.randomUUID();
  const assistant = await Message.create({
    conversationId: input.conversation._id,
    workspaceId: input.workspaceId,
    role: 'assistant',
    content: input.content,
    citations: input.citations,
    structuredResponse: input.structuredResponse,
    confidence: input.confidence,
    evidenceFound: input.evidenceFound,
    modelUsed: input.modelUsed,
    requestId,
  });

  input.conversation.lastMessagePreview = input.structuredResponse.summary.slice(
    0,
    160
  );
  input.conversation.lastMessageAt = new Date();
  input.conversation.updatedAt = new Date();
  await input.conversation.save();

  await writeAuditLog({
    action: 'chat.ask',
    resourceType: 'conversation',
    resourceId: input.conversation._id.toString(),
    workspaceId: input.workspaceId,
    actorId: input.userId,
    metadata: { question: input.question.slice(0, 200), requestId },
    req: input.req,
  });

  return {
    conversationId: input.conversation._id.toString(),
    conversationTitle: input.conversation.title,
    conversation: mapConversation(input.conversation),
    message: {
      id: assistant._id.toString(),
      role: assistant.role,
      content: assistant.content,
      citations: assistant.citations,
      structuredResponse: assistant.structuredResponse,
      confidence: assistant.confidence,
      evidenceFound: assistant.evidenceFound,
      model: assistant.modelUsed,
      createdAt: assistant.createdAt,
    },
  };
}

export async function exportConversation(user: AuthUser, id: string) {
  const data = await getConversation(user, id);
  const lines = [
    `# ${data.conversation.title}`,
    `Exported: ${new Date().toISOString()}`,
    '',
  ];
  for (const msg of data.messages) {
    lines.push(`## ${msg.role.toUpperCase()}`);
    lines.push(msg.content);
    if (msg.citations?.length) {
      lines.push('\nCitations:');
      for (const c of msg.citations) {
        lines.push(
          `- ${c.documentName}${c.pageNumber ? ` p.${c.pageNumber}` : ''}: ${c.excerpt}`
        );
      }
    }
    lines.push('');
  }
  return {
    filename: `${data.conversation.title.replace(/[^\w\-]+/g, '_').slice(0, 40)}.md`,
    content: lines.join('\n'),
  };
}
