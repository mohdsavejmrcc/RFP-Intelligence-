export type RoleName =
  | 'super_admin'
  | 'admin'
  | 'manager'
  | 'client'
  | 'viewer';

export interface User {
  id: string;
  email: string;
  name: string;
  role: RoleName;
  permissions: string[];
  workspaceIds: string[];
  activeWorkspaceId?: string;
  isActive: boolean;
  mustChangePassword: boolean;
  authProvider?: 'local' | 'tenneo';
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
  code?: string;
  details?: unknown;
}

export interface PaginatedMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface DashboardData {
  users: {
    total: number;
    active: number;
    byRole: Array<{ role: string; count: number }>;
  };
  workspaces: { total: number };
  documents: {
    total: number;
    indexed: number;
    pending: number;
    failed: number;
  };
  rfps: {
    total: number;
    analysed: number;
    overallCompliance: number | null;
  };
  gaps: { pending: number };
  processing: {
    queueDepth: number;
    currentlyProcessing: number;
  };
  ai: {
    provider: string;
    llmModel: string;
    embeddingModel: string;
    configured: boolean;
  };
  recentDocuments?: Array<{
    id: string;
    name: string;
    processingStatus: string;
    category: string;
    createdAt: string;
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    actorEmail?: string;
    createdAt: string;
  }>;
}

export interface SystemHealth {
  status: string;
  services: Record<
    string,
    {
      status: string;
      url?: string;
      readyState?: number;
      note?: string;
    }
  >;
  timestamp: string;
}

export interface AiConfig {
  id: string;
  llmProvider: string;
  ollamaBaseUrl: string;
  llmModel: string;
  embeddingModel: string;
  rerankerModel?: string;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  similarityThreshold: number;
  temperature: number;
  maxTokens: number;
  contextWindow: number;
  isActive: boolean;
  updatedAt: string;
}
