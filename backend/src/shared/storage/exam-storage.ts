import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { AppError } from '../../middleware/errorHandler';
import { getBucket, getS3Client, isS3Configured, putObject, deleteObject } from '../s3/s3-client';

export const ALLOWED_QP_MIMES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
] as const;

export const QP_MAX_BYTES = 15 * 1024 * 1024; // 15 MiB

const VAULT_ROOT = path.resolve(__dirname, '../../../.exam-vault');

let cachedVaultSecret: string | undefined;
let cachedVaultKey: Buffer | undefined;

function getVaultKey(): Buffer {
  const secret = process.env.EXAM_VAULT_SECRET || process.env.JWT_SECRET || 'juvion-dev-qp-vault-key-change-me';
  if (!cachedVaultKey || cachedVaultSecret !== secret) {
    cachedVaultSecret = secret;
    cachedVaultKey = crypto.scryptSync(secret, 'juvion-qp-vault-v1', 32);
  }
  return cachedVaultKey;
}

function resolveSafeVaultPath(storageKey: string): string {
  const cleaned = storageKey.replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleaned || cleaned.includes('..') || !cleaned.startsWith('colleges/')) {
    throw new AppError(400, 'Invalid confidential vault key');
  }
  const full = path.resolve(VAULT_ROOT, `${cleaned}.enc`);
  if (!full.startsWith(VAULT_ROOT + path.sep)) {
    throw new AppError(400, 'Path traversal rejected');
  }
  return full;
}

export function validateQuestionPaperFile(buffer: Buffer, declaredMime: string, _originalFilename = 'paper.pdf'): {
  mimeType: string;
  extension: string;
  sha256: string;
} {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new AppError(400, 'Uploaded question paper file is empty');
  }
  if (buffer.length > QP_MAX_BYTES) {
    throw new AppError(400, 'Question paper file exceeds 15 MiB limit');
  }
  if (!ALLOWED_QP_MIMES.includes(declaredMime as any)) {
    throw new AppError(400, 'Only PDF, DOCX, or plain text question papers are allowed');
  }

  // Magic-byte signature check
  if (declaredMime === 'application/pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new AppError(400, 'File bytes do not match PDF signature (%PDF-)');
    }
  } else if (declaredMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
      throw new AppError(400, 'File bytes do not match DOCX ZIP signature');
    }
  } else {
    // Reject obvious binary bytes in text uploads
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (sample.includes(0)) {
      throw new AppError(400, 'Text question paper contains binary null bytes');
    }
  }

  const ext =
    declaredMime === 'application/pdf'
      ? 'pdf'
      : declaredMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ? 'docx'
        : 'txt';

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { mimeType: declaredMime, extension: ext, sha256 };
}

export function buildQuestionPaperStorageKey(
  collegeId: string,
  questionPaperId: string,
  version: number,
  extension: string,
): string {
  const token = crypto.randomBytes(6).toString('hex');
  return `colleges/${collegeId}/question-papers/${questionPaperId}/v${version}-${token}.${extension}`;
}

export async function storeConfidentialQuestionPaper(input: {
  storageKey: string;
  buffer: Buffer;
  mimeType: string;
}): Promise<{ storageProvider: 's3' | 'local_encrypted'; encryptionIv?: string; encryptionTag?: string }> {
  const key = getVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(input.buffer), cipher.final()]);
  const tag = cipher.getAuthTag();

  if (isS3Configured()) {
    await putObject({
      key: input.storageKey,
      body: encrypted,
      contentType: 'application/octet-stream',
      metadata: { originalMime: input.mimeType },
    });
    return {
      storageProvider: 's3',
      encryptionIv: iv.toString('hex'),
      encryptionTag: tag.toString('hex'),
    };
  }

  const targetPath = resolveSafeVaultPath(input.storageKey);
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.promises.writeFile(targetPath, encrypted, { mode: 0o600 });
  return {
    storageProvider: 'local_encrypted',
    encryptionIv: iv.toString('hex'),
    encryptionTag: tag.toString('hex'),
  };
}

export async function readConfidentialQuestionPaper(input: {
  storageProvider: 's3' | 'local_encrypted';
  storageKey: string;
  encryptionIv: string;
  encryptionTag: string;
}): Promise<Buffer> {
  let ciphertext: Buffer;
  if (input.storageProvider === 's3') {
    const res = await getS3Client().send(new GetObjectCommand({ Bucket: getBucket(), Key: input.storageKey }));
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) throw new AppError(404, 'Question paper binary missing in private object store');
    ciphertext = Buffer.from(bytes);
  } else {
    const full = resolveSafeVaultPath(input.storageKey);
    if (!fs.existsSync(full)) {
      throw new AppError(404, 'Question paper file missing in private encrypted vault');
    }
    ciphertext = await fs.promises.readFile(full);
  }

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getVaultKey(),
    Buffer.from(input.encryptionIv, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(input.encryptionTag, 'hex'));
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export async function deleteConfidentialQuestionPaper(input: {
  storageProvider?: 's3' | 'local_encrypted';
  storageKey?: string;
}): Promise<void> {
  if (!input.storageKey) return;
  if (input.storageProvider === 's3' && isS3Configured()) {
    await deleteObject(input.storageKey).catch(() => undefined);
    return;
  }
  if (input.storageProvider === 'local_encrypted') {
    const full = resolveSafeVaultPath(input.storageKey);
    await fs.promises.unlink(full).catch(() => undefined);
  }
}
