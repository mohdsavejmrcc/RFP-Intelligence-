import { api } from './api';
import type { ApiResponse, PaginatedMeta } from '../types';

export interface ChatCitation {
  documentId: string;
  documentName: string;
  pageNumber?: number;
  sectionTitle?: string;
  excerpt: string;
  score?: number;
  chunkId?: string;
}

export interface CompliancePayload {
  rfpTitle: string;
  overallCompliance: number | null;
  totalRequirements: number;
  green: number;
  orange: number;
  red: number;
  highRiskTitles?: string[];
}

export interface StructuredResponse {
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
  compliance?: CompliancePayload;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations?: ChatCitation[];
  structuredResponse?: StructuredResponse;
  confidence?: string;
  evidenceFound?: boolean;
  model?: string;
  createdAt: string;
}

export interface KnowledgeScope {
  mode: 'all' | 'documents' | 'folder' | 'category' | 'rfp' | 'requirement';
  documentIds?: string[];
  folderId?: string;
  category?: string;
}

export interface ConversationItem {
  id: string;
  title: string;
  status?: string;
  isPinned?: boolean;
  isArchived?: boolean;
  conversationType?: string;
  selectedRfpId?: string;
  selectedRequirementId?: string;
  knowledgeScope?: KnowledgeScope;
  lastMessagePreview?: string;
  lastMessageAt?: string;
  createdAt: string;
  updatedAt: string;
}

export async function listConversations(params?: {
  page?: number;
  limit?: number;
  archived?: boolean;
  pinned?: boolean;
  search?: string;
  conversationType?: string;
}) {
  const { data } = await api.get('/chat/conversations', {
    params: {
      page: params?.page ?? 1,
      limit: params?.limit ?? 30,
      archived: params?.archived ? 'true' : 'false',
      pinned: params?.pinned ? 'true' : undefined,
      search: params?.search || undefined,
      conversationType: params?.conversationType || undefined,
    },
  });
  return {
    items: data.data as ConversationItem[],
    meta: data.meta as PaginatedMeta,
  };
}

export async function searchConversations(q: string, page = 1, limit = 20) {
  const { data } = await api.get('/chat/search', {
    params: { q, page, limit },
  });
  return {
    items: data.data as ConversationItem[],
    meta: data.meta as PaginatedMeta,
  };
}

export async function getSuggestedQuestions() {
  const { data } = await api.get<ApiResponse<{ suggestedQuestions: string[] }>>(
    '/chat/suggested'
  );
  return data.data.suggestedQuestions;
}

export async function createConversation(input?: {
  title?: string;
  selectedRfpId?: string;
  selectedRequirementId?: string;
  knowledgeScope?: KnowledgeScope;
}) {
  const { data } = await api.post<ApiResponse<{ conversation: ConversationItem }>>(
    '/chat/conversations',
    input ?? {}
  );
  return data.data.conversation;
}

export async function getConversation(id: string) {
  const { data } = await api.get(`/chat/conversations/${id}`);
  return data.data as {
    conversation: ConversationItem;
    messages: ChatMessage[];
  };
}

export async function askQuestion(payload: {
  question: string;
  conversationId?: string;
  selectedRfpId?: string;
  selectedRequirementId?: string;
  knowledgeScope?: KnowledgeScope;
}) {
  const { data } = await api.post<
    ApiResponse<{
      conversationId: string;
      conversationTitle: string;
      conversation: ConversationItem;
      message: ChatMessage;
    }>
  >('/chat', payload);
  return data.data;
}

export async function updateConversation(
  id: string,
  payload: Partial<{
    title: string;
    isPinned: boolean;
    isArchived: boolean;
    selectedRfpId: string | null;
    selectedRequirementId: string | null;
    knowledgeScope: KnowledgeScope;
  }>
) {
  const { data } = await api.patch(`/chat/conversations/${id}`, payload);
  return data.data.conversation as ConversationItem;
}

export async function renameConversation(id: string, title: string) {
  return updateConversation(id, { title });
}

export async function pinConversation(id: string) {
  const { data } = await api.post(`/chat/conversations/${id}/pin`);
  return data.data.conversation as ConversationItem;
}

export async function archiveConversation(id: string) {
  const { data } = await api.post(`/chat/conversations/${id}/archive`);
  return data.data.conversation as ConversationItem;
}

export async function restoreConversation(id: string) {
  const { data } = await api.post(`/chat/conversations/${id}/restore`);
  return data.data.conversation as ConversationItem;
}

export async function deleteConversation(id: string) {
  await api.delete(`/chat/conversations/${id}`);
}

export async function exportConversation(id: string) {
  const res = await api.get(`/chat/conversations/${id}/export`, {
    responseType: 'blob',
  });
  return res.data as Blob;
}
