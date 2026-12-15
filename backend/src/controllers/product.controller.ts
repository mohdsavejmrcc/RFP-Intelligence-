import { Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler';
import * as productService from '../services/product.service';
import { ApiError } from '../utils/ApiError';

const capabilityStatus = z.enum([
  'AVAILABLE',
  'PARTIALLY_AVAILABLE',
  'NOT_AVAILABLE',
  'PLANNED',
  'NEEDS_CLARIFICATION',
]);

const catalogModuleSchema = z.object({
  key: z.string().optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  capabilities: z
    .array(
      z.object({
        key: z.string().optional(),
        name: z.string().min(1),
        description: z.string().min(1),
        functionalSpecs: z.string().optional(),
        technicalSpecs: z.string().optional(),
        functional_specs: z.string().optional(),
        technical_specs: z.string().optional(),
        status: capabilityStatus.optional(),
        limitations: z.array(z.string()).optional(),
        tags: z.array(z.string()).optional(),
      })
    )
    .default([]),
});

export const listVersions = asyncHandler(async (req: Request, res: Response) => {
  const data = await productService.listVersions(req.user!);
  res.json({ success: true, data });
});

export const listCapabilities = asyncHandler(
  async (req: Request, res: Response) => {
    const versionId =
      typeof req.query.versionId === 'string' ? req.query.versionId : undefined;
    const data = await productService.listCapabilities(req.user!, versionId);
    res.json({ success: true, data });
  }
);

export const createVersion = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      versionLabel: z.string().min(1).max(64),
      notes: z.string().optional(),
      productName: z.string().optional(),
    })
    .parse(req.body);
  const data = await productService.createVersion(req.user!, body, req);
  res.status(201).json({ success: true, data });
});

export const cloneVersion = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      sourceVersionId: z.string().optional(),
      versionLabel: z.string().min(1).max(64),
      notes: z.string().optional(),
    })
    .parse(req.body);
  const data = await productService.cloneVersion(req.user!, body, req);
  res.status(201).json({ success: true, data });
});

export const publishVersion = asyncHandler(
  async (req: Request, res: Response) => {
    const data = await productService.publishVersion(
      req.user!,
      req.params.id,
      req
    );
    res.json({ success: true, data });
  }
);

export const restoreVersion = asyncHandler(
  async (req: Request, res: Response) => {
    const data = await productService.restoreVersion(req.user!, req.params.id, req);
    res.json({ success: true, data });
  }
);

export const upsertModule = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      contextVersionId: z.string().min(1),
      key: z.string().min(1),
      name: z.string().min(1),
      description: z.string().optional(),
      sortOrder: z.number().optional(),
    })
    .parse(req.body);
  const data = await productService.upsertModule(req.user!, body);
  res.json({ success: true, data });
});

export const upsertCapability = asyncHandler(
  async (req: Request, res: Response) => {
    const body = z
      .object({
        contextVersionId: z.string().min(1),
        moduleKey: z.string().min(1),
        key: z.string().min(1),
        name: z.string().min(1),
        description: z.string().min(1),
        functionalSpecs: z.string().optional(),
        technicalSpecs: z.string().optional(),
        status: capabilityStatus.optional(),
        supportedConfigurations: z.array(z.string()).optional(),
        limitations: z.array(z.string()).optional(),
        dependencies: z.array(z.string()).optional(),
        tags: z.array(z.string()).optional(),
      })
      .parse(req.body);
    const data = await productService.upsertCapability(req.user!, body);
    res.json({ success: true, data });
  }
);

export const importCatalog = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      contextVersionId: z.string().min(1),
      productName: z.string().optional(),
      modules: z.array(catalogModuleSchema).min(1),
      replace: z.boolean().optional(),
    })
    .parse(req.body);
  const data = await productService.importCatalog(req.user!, body, req);
  res.json({ success: true, data });
});

export const deactivateCapability = asyncHandler(
  async (req: Request, res: Response) => {
    const data = await productService.deactivateCapability(
      req.user!,
      req.params.id,
      req
    );
    res.json({ success: true, data });
  }
);

export const cleanCatalog = asyncHandler(async (req: Request, res: Response) => {
  const data = await productService.cleanCatalog(req.user!, req.params.id, req);
  res.json({ success: true, data });
});

export const processDocument = asyncHandler(
  async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) throw ApiError.badRequest('Product document file is required');
    const contextVersionId = String(req.body.contextVersionId || '');
    const replace =
      String(req.body.replace || '').toLowerCase() === 'true' ||
      req.body.replace === true;
    const data = await productService.processProductDocument(
      req.user!,
      { contextVersionId, file, replace },
      req
    );
    res.json({ success: true, data });
  }
);

export const listSourceDocuments = asyncHandler(
  async (req: Request, res: Response) => {
    const data = await productService.listSourceDocuments(req.user!);
    res.json({ success: true, data });
  }
);

export const seedBaseline = asyncHandler(async (req: Request, res: Response) => {
  const workspaceId = await productService.resolveProductWorkspace(req.user!);
  const version = await productService.ensureProductContextSeeded(
    workspaceId,
    req.user!.id
  );
  const snapshot = await productService.getVersionSnapshot(version._id.toString());
  res.json({ success: true, data: snapshot });
});
