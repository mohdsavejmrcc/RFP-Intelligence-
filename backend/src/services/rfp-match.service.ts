import { Types } from 'mongoose';
import { Rfp, RfpRequirement } from '../models';
import { env } from '../config/env';
import { getAiConfig } from './admin.service';
import {
  ensureLiveContext,
  ensureVersionEmbeddings,
  getVersionSnapshot,
} from './product.service';
import {
  loadCapabilityVectors,
  searchSimilarCapabilities,
  countEmbeddingsForVersion,
} from './capability-embedding.service';
import { embedRequirementsSession } from './rfp-embedding.service';
import { ComplianceStatus } from '../models/RfpRequirement';

export type CatalogCapability = {
  key?: string;
  id?: string;
  name?: string;
  description?: string;
  [key: string]: unknown;
};

export type StatusEmit = (
  status: string,
  progress: number,
  extra?: Record<string, unknown>
) => void;

type Assessed = {
  compliance_status: ComplianceStatus;
  compliance_percentage: number;
  ai_analysis: string;
  missing_elements?: string[];
  recommended_actions?: string[];
  confidence_score?: number;
  match_strength?: string;
  matched_capability_key?: string | null;
  matched_capability_name?: string | null;
  related_module?: string | null;
  recommendation_type?: string | null;
  identified_gap?: string | null;
};

function buildInternalEvidence(a: Assessed) {
  if (!a.matched_capability_key && !a.matched_capability_name) return [];
  return [
    {
      documentId: 'product-9.0',
      documentName: 'Product 9.0 catalog',
      excerpt: (a.ai_analysis || '').slice(0, 800),
      score: a.confidence_score,
      checklistStatus: (a.compliance_status || 'GREY') as ComplianceStatus,
      matchedCapabilityKey: a.matched_capability_key || undefined,
      matchedCapabilityName: a.matched_capability_name || undefined,
      recommendationType: a.recommendation_type || undefined,
      relatedModule: a.related_module || undefined,
    },
  ];
}

async function shortlistCatalogForChunk(
  versionId: string,
  chunk: InstanceType<typeof RfpRequirement>[],
  fullCatalog: CatalogCapability[]
): Promise<CatalogCapability[]> {
  const totalEmb = await countEmbeddingsForVersion(versionId);
  if (totalEmb < 5 || fullCatalog.length <= 48) {
    return fullCatalog;
  }
  const keys = new Set<string>();
  for (const reqDoc of chunk) {
    const query = [
      reqDoc.title,
      reqDoc.description,
      reqDoc.intelligence?.normalizedText,
    ]
      .filter(Boolean)
      .join('\n');
    const hits = await searchSimilarCapabilities({
      contextVersionId: versionId,
      queryText: query,
      topK: 14,
    });
    for (const h of hits) keys.add(h.capabilityKey);
  }
  if (keys.size < 6) return fullCatalog;
  const short = fullCatalog.filter((c) => keys.has(String(c.key || '')));
  return short.length >= 12 ? short : fullCatalog;
}

/** Match requirement rows against live Product 9.0 (cross-matrix when eligible). */
export async function runPointerMatchingBatch(params: {
  workspaceId: string;
  rfpId: string;
  userId: string;
  reqDocs: InstanceType<typeof RfpRequirement>[];
  emit: StatusEmit;
  progressFrom?: number;
  progressTo?: number;
  /** Skip blocking product embed sync (gap rematch — catalog unchanged). */
  lightProductSync?: boolean;
}): Promise<{ matched: number }> {
  const {
    workspaceId,
    rfpId,
    userId,
    reqDocs,
    emit,
    progressFrom = 50,
    progressTo = 90,
    lightProductSync = false,
  } = params;

  if (!reqDocs.length) return { matched: 0 };

  const config = await getAiConfig();
  const productVersion = await ensureLiveContext(workspaceId, userId);
  const versionId = productVersion._id.toString();
  if (lightProductSync) {
    void ensureVersionEmbeddings(versionId).catch((err) => {
      console.warn('[rfp-match] embedding sync failed', err);
    });
  } else {
    await ensureVersionEmbeddings(versionId).catch((err) => {
      console.warn('[rfp-match] embedding sync failed', err);
    });
  }
  const snapshot = await getVersionSnapshot(versionId);

  await Rfp.findByIdAndUpdate(rfpId, {
    $set: { productContextVersionId: productVersion._id },
  });

  emit('Matching', progressFrom, {
    stage: 'temporary_embeddings',
    requirementCount: reqDocs.length,
    productContextVersion: productVersion.versionLabel,
  });

  const catalogAll = snapshot.capabilities as CatalogCapability[];
  const useCrossMatch =
    catalogAll.length > 0 && catalogAll.length <= env.matchFullCrossMax;

  const reqEmbedInputs = reqDocs.map((reqDoc) => ({
    workspaceId,
    rfpId,
    requirementId: reqDoc._id.toString(),
    requirementKey: reqDoc.requirementKey,
    title: reqDoc.title,
    description: reqDoc.description,
    originalClause: reqDoc.originalClause,
    normalizedText: reqDoc.intelligence?.normalizedText,
    interpretation: reqDoc.intelligence?.interpretation,
    category: reqDoc.category,
  }));

  const embedMetrics = { newlyEmbedded: 0, reused: 0 };
  const requirementEmbeddings = useCrossMatch
    ? await embedRequirementsSession(reqEmbedInputs, embedMetrics)
    : null;

  if (useCrossMatch) {
    emit('Matching', progressFrom + 1, {
      stage: 'temporary_embeddings',
      newlyEmbedded: embedMetrics.newlyEmbedded,
      reusedEmbeddings: embedMetrics.reused,
      requirementCount: reqDocs.length,
    });
  }

  let capabilityEmbeddings: Record<string, number[]> | null = null;
  if (useCrossMatch) {
    const loaded = await loadCapabilityVectors(versionId);
    capabilityEmbeddings = {};
    for (const row of loaded) {
      capabilityEmbeddings[row.capabilityKey] = row.embedding;
    }
  }

  const vectorCoverage =
    capabilityEmbeddings && catalogAll.length
      ? Object.keys(capabilityEmbeddings).length / catalogAll.length
      : 0;

  const crossReady =
    useCrossMatch &&
    capabilityEmbeddings &&
    vectorCoverage >= 0.85 &&
    requirementEmbeddings?.every((v) => v && v.length > 0);

  emit('Matching', progressFrom + 2, {
    stage: crossReady ? 'cross_matrix_matching' : 'semantic_matching',
    matchCount: reqDocs.length,
  });

  let completed = 0;
  const batchSize = crossReady ? reqDocs.length : env.matchMode === 'fast' ? 40 : 16;
  const span = progressTo - progressFrom;

  const buildPersistOp = (
    reqDoc: (typeof reqDocs)[number],
    a: Assessed | null,
    failText?: string
  ) => {
    if (!a) {
      return {
        updateOne: {
          filter: { _id: reqDoc._id },
          update: {
            $set: {
              aiAnalysis: failText || 'Assessment failed',
              assessmentStatus: 'assessed',
              complianceStatus: 'GREY' as ComplianceStatus,
              compliancePercentage: 0,
              missingElements: ['Assessment could not be completed'],
              recommendationType: 'Human Review',
            },
          },
        },
      };
    }
    return {
      updateOne: {
        filter: { _id: reqDoc._id },
        update: {
          $set: {
            complianceStatus: a.compliance_status,
            compliancePercentage: a.compliance_percentage,
            aiAnalysis: a.ai_analysis,
            missingElements: a.missing_elements || [],
            recommendedActions: a.recommended_actions || [],
            confidenceScore: a.confidence_score || 0,
            modelUsed: config.llmModel,
            assessmentStatus: 'assessed',
            assessedAt: new Date(),
            matchedCapabilityKey: a.matched_capability_key || undefined,
            matchedCapabilityName: a.matched_capability_name || undefined,
            matchStrength: a.match_strength || undefined,
            recommendationType: a.recommendation_type || undefined,
            relatedModule: a.related_module || undefined,
            identifiedGap: a.identified_gap || undefined,
            evidence: buildInternalEvidence(a),
            originalAiAssessment: {
              complianceStatus: a.compliance_status,
              compliancePercentage: a.compliance_percentage,
              aiAnalysis: a.ai_analysis,
            },
          },
          $unset: { override: 1 },
        },
      },
    };
  };

  for (let offset = 0; offset < reqDocs.length; offset += batchSize) {
    const chunk = reqDocs.slice(offset, offset + batchSize);
    const catalog = crossReady
      ? catalogAll
      : await shortlistCatalogForChunk(versionId, chunk, catalogAll);
    const chunkEmbeddings = crossReady
      ? requirementEmbeddings!.slice(offset, offset + chunk.length)
      : undefined;

    const matchStage = crossReady ? 'cross_matrix_matching' : 'semantic_matching';
    emit('Matching', progressFrom + 3, {
      stage: matchStage,
      completedRequirements: offset,
      totalRequirements: reqDocs.length,
      catalogSize: catalog.length,
      crossMatch: crossReady,
    });

    const assessRes = await fetch(`${env.aiServiceUrl}/v1/rfp/assess-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requirements: chunk.map((reqDoc) => ({
          title: reqDoc.title,
          description: reqDoc.description,
          original_clause: reqDoc.originalClause,
          normalized_text: reqDoc.intelligence?.normalizedText,
          interpretation: reqDoc.intelligence?.interpretation,
          category: reqDoc.category,
          mandatory: reqDoc.mandatory,
        })),
        workspace_id: workspaceId,
        product_capabilities: catalog,
        product_context_version: snapshot.version.versionLabel,
        top_k: Math.min(config.topK || 8, 8),
        ollama_base_url: config.ollamaBaseUrl,
        llm_model: config.llmModel,
        embedding_model: config.embeddingModel,
        match_mode: env.matchMode,
        cross_match: Boolean(crossReady),
        requirement_embeddings: chunkEmbeddings,
        capability_embeddings: crossReady ? capabilityEmbeddings : undefined,
        lexical_top_k: env.matchLexicalTopK,
      }),
    });

    if (!assessRes.ok) {
      const failText = await assessRes.text();
      const ops = chunk.map((reqDoc) =>
        buildPersistOp(reqDoc, null, `Assessment failed: ${failText}`)
      );
      await RfpRequirement.bulkWrite(ops);
      completed += chunk.length;
      emit(
        'Matching',
        progressFrom + Math.round((completed / reqDocs.length) * span),
        {
          stage: 'saving_results',
          completedRequirements: completed,
          totalRequirements: reqDocs.length,
        }
      );
      continue;
    }

    const batch = (await assessRes.json()) as { assessments?: Assessed[] };
    const assessments = batch.assessments || [];
    const ops = chunk.map((reqDoc, i) =>
      buildPersistOp(
        reqDoc,
        assessments[i] || null,
        'Assessment missing from batch'
      )
    );
    await RfpRequirement.bulkWrite(ops);
    completed += chunk.length;
    emit(
      'Matching',
      progressFrom + Math.round((completed / reqDocs.length) * span),
      {
        stage: 'saving_results',
        completedRequirements: completed,
        totalRequirements: reqDocs.length,
      }
    );
  }

  return { matched: reqDocs.length };
}

export function isOutOfProductScope(req: {
  recommendationType?: string;
  aiAnalysis?: string;
}): boolean {
  if (req.recommendationType === 'Bid Response') return true;
  const analysis = (req.aiAnalysis || '').toLowerCase();
  return (
    analysis.includes('verdict\nnot a product requirement') ||
    analysis.includes('not a product requirement')
  );
}

export async function summarizeRfpAssessment(rfpId: string | Types.ObjectId) {
  const rfp = await Rfp.findById(rfpId);
  if (!rfp) return;
  const mandatoryRows = await RfpRequirement.find({
    rfpId: rfp._id,
    mandatory: true,
    complianceStatus: { $in: ['RED', 'ORANGE'] },
  }).lean();
  const mandatoryFailures = mandatoryRows.filter((r) => !isOutOfProductScope(r)).length;

  try {
    const summarizeRes = await fetch(`${env.aiServiceUrl}/v1/rfp/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: rfp.title,
        total: rfp.requirementCount,
        green: rfp.fullyCompliant,
        orange: rfp.partiallyCompliant,
        red: rfp.notCompliant,
        grey: rfp.needsClarification,
        compliance_pct: rfp.overallCompliance,
        mandatory_failures: mandatoryFailures,
      }),
    });
    if (summarizeRes.ok) {
      const summary = (await summarizeRes.json()) as {
        executive_summary?: string;
        final_assessment?: string;
      };
      await Rfp.findByIdAndUpdate(rfp._id, {
        $set: {
          executiveSummary: summary.executive_summary,
          finalAssessment: summary.final_assessment,
        },
      });
    }
  } catch {
    // non-fatal
  }
}