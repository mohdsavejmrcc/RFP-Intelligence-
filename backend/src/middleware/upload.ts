import multer from 'multer';
import path from 'path';
import { env } from '../config/env';
import { ALLOWED_EXTENSIONS } from '../constants/documents';
import { ApiError } from '../utils/ApiError';

const storage = multer.memoryStorage();

function fileFilter(
  _req: Express.Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
) {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    return cb(
      ApiError.badRequest(
        `Unsupported file type ${ext}. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`
      )
    );
  }
  cb(null, true);
}

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.maxFileSizeMb * 1024 * 1024,
    files: 20,
  },
});

const AVATAR_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];

function avatarFileFilter(
  _req: Express.Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
) {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!AVATAR_EXTENSIONS.includes(ext)) {
    return cb(ApiError.badRequest('Avatar must be PNG, JPG, or WEBP'));
  }
  cb(null, true);
}

export const avatarUpload = multer({
  storage,
  fileFilter: avatarFileFilter,
  limits: {
    fileSize: 2 * 1024 * 1024,
    files: 1,
  },
});
