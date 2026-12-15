export const DOCUMENT_CATEGORIES = [
  'Company Profile',
  'Technical Capabilities',
  'Infrastructure',
  'Security',
  'Compliance',
  'Certifications',
  'Policies',
  'Previous Projects',
  'Case Studies',
  'Financial Documents',
  'HR Documents',
  'Product Documentation',
  'Other',
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const PROCESSING_STATUSES = [
  'Uploaded',
  'Extracting',
  'Chunking',
  'Embedding',
  'Indexed',
  'Failed',
  'Reprocessing',
] as const;

export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

export const ALLOWED_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.txt',
  '.csv',
  '.md',
] as const;

export const MIME_BY_EXT: Record<string, string[]> = {
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  '.xls': ['application/vnd.ms-excel'],
  '.xlsx': [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
  '.ppt': ['application/vnd.ms-powerpoint'],
  '.pptx': [
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
  '.txt': ['text/plain'],
  '.csv': ['text/csv', 'application/vnd.ms-excel', 'text/plain'],
  '.md': ['text/markdown', 'text/plain'],
};
