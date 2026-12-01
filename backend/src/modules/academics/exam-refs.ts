import { Model, Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';

/** Escape special regex characters in user search strings. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Assert a single optional ID is valid ObjectId and exists within `collegeId`. */
export async function assertCollegeRef(
  model: Model<any>,
  collegeId: string,
  id: string | Types.ObjectId | undefined | null,
  label: string,
): Promise<void> {
  if (!id) return;
  const str = String(id);
  if (!Types.ObjectId.isValid(str)) {
    throw new AppError(400, `Invalid ${label} identifier`);
  }
  const exists = await model.exists({ _id: str, collegeId });
  if (!exists) {
    throw new AppError(400, `${label} does not belong to this institution or does not exist`);
  }
}

/** Assert every unique ID in an array belongs to `collegeId`. */
export async function assertCollegeRefs(
  model: Model<any>,
  collegeId: string,
  ids: Array<string | Types.ObjectId> | undefined,
  label: string,
): Promise<void> {
  if (!ids || ids.length === 0) return;
  const unique = [...new Set(ids.map((id) => String(id)))];
  for (const id of unique) {
    if (!Types.ObjectId.isValid(id)) {
      throw new AppError(400, `Invalid ${label} identifier`);
    }
  }
  const count = await model.countDocuments({ _id: { $in: unique }, collegeId });
  if (count !== unique.length) {
    throw new AppError(400, `One or more ${label} entries do not belong to this institution`);
  }
}
