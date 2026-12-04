import { CourseOffering } from '../../models/academic-ops/CourseOffering';
import { Enrollment } from '../../models/academic-ops/Enrollment';
import { CurriculumMap } from '../../models/academic-ops/CurriculumMap';
import { AttendanceSummary } from '../../models/academic-ops/AttendanceSummary';
import { AttendanceAlert } from '../../models/academic-ops/AttendanceAlert';
import { emitRiskSignal } from '../welfare/risk-emitters';
import { CondonationRequest } from '../../models/academic-ops/CondonationRequest';
import { InternalAssessment } from '../../models/academic-ops/InternalAssessment';
import { InternalMark } from '../../models/academic-ops/InternalMark';
import { ExternalMark } from '../../models/academic-ops/ExternalMark';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { Backlog } from '../../models/academic-ops/Backlog';
import { PromotionDecision } from '../../models/academic-ops/PromotionDecision';
import { SeatingPlan } from '../../models/academic-ops/SeatingPlan';
import { InvigilationRoster } from '../../models/academic-ops/InvigilationRoster';
import { COAttainmentRecord } from '../../models/academic-ops/COAttainmentRecord';
import { POAttainmentRecord } from '../../models/academic-ops/POAttainmentRecord';
import { ProgrammeHealthMetrics } from '../../models/academic-ops/ProgrammeHealthMetrics';
import { AttainmentRun } from '../../models/academic-ops/AttainmentRun';
import { Section } from '../../models/academic-structure/Section';
import { Semester } from '../../models/academic-structure/Semester';
import { ElectiveAllocation } from '../../models/academic-ops/ElectiveAllocation';
import { CourseOutcome } from '../../models/academic-ops/CourseOutcome';
import { LessonPlan } from '../../models/academic-ops/LessonPlan';
import { Student } from '../../models/people/Student';
import { FinancialHold } from '../../models/finance/FinancialHold';
import { AppError } from '../../middleware/errorHandler';
import { attendanceCategory, courseAttendanceFor } from './attendance-formula';
import { createAuditLog } from '../../shared/audit';
import { computeGradesForSemester, computeSemesterResults as computeSemesterResultsAuthoritative } from './service';
import { reviewSessionCondonation } from './exam-eligibility-service';
import {
  assertStudentVisible, isSelfScoped, lockedStudentIds, overrideReason,
  reopenBoardReviewResults, scopedStudentIds, assertStudentsInScope, intersectStudentIds,
} from './result-visibility';
import type { AuthScope } from '../../shared/rbac/types';
import { paginate as _paginate } from '../../shared/pagination';
import * as feePinService from '../finance/fee-pin-service';
import { FeeStructureNotFoundError } from '../finance/fee-pin-service';
import { resolveStudentYearOfStudy } from '../finance/resolve-year-of-study';


// ═══════════════════════════════════════════════════════════════
// §1  Curriculum & Scheduling (6 functions)
// ═══════════════════════════════════════════════════════════════

/**
 * 1. Instantiate curriculum — creates CourseOfferings from CurriculumMap entries
 */
export async function instantiateCurriculum(
  collegeId: string,
  data: { semesterId: string; regulationId: string; programmeId: string; branchId: string; academicYearId: string },
  performedBy: string,
) {
  const entries = await CurriculumMap.find({
    collegeId,
    regulationId: data.regulationId,
    programmeId: data.programmeId,
    branchId: data.branchId,
  }).lean();

  if (!entries.length) {
    throw new AppError(404, 'No curriculum map entries found for the given regulation, programme, and branch');
  }

  // Find a default section for the branch (first available)
  const defaultSection = await Section.findOne({ collegeId, branchId: data.branchId }).lean();
  const sectionId = defaultSection ? String(defaultSection._id) : data.branchId; // fallback

  let created = 0;
  for (const entry of entries) {
    const existing = await CourseOffering.findOne({
      collegeId,
      courseId: entry.courseId,
      semesterId: data.semesterId,
    });
    if (!existing) {
      await CourseOffering.create({
        collegeId,
        courseId: entry.courseId,
        semesterId: data.semesterId,
        sectionId,
        facultyId: data.programmeId, // placeholder — must be assigned later
        status: 'draft',
      });
      created++;
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'CourseOffering',
    entityId: data.semesterId,
    entityName: `Curriculum instantiation (${created} offerings)`,
    action: 'create',
    changes: [{ field: 'count', displayName: 'Offerings Created', oldValue: 0, newValue: created }],
    performedBy,
  });

  return { created, total: entries.length };
}

/**
 * 2. Form sections — divide batch students into sections
 */
export async function formSections(
  collegeId: string,
  data: { batchId: string; semesterId: string; maxPerSection?: number },
  performedBy: string,
) {
  const maxPerSection = data.maxPerSection ?? 60;

  const studentCount = await Student.countDocuments({
    collegeId,
    batchId: data.batchId,
    status: 'active',
  });

  if (studentCount === 0) {
    throw new AppError(404, 'No active students found in this batch');
  }

  const sectionCount = Math.ceil(studentCount / maxPerSection);
  const students = await Student.find({
    collegeId,
    batchId: data.batchId,
    status: 'active',
  }).select('_id branchId').lean();

  // Determine branch from first student
  const branchId = students[0]?.branchId ? String(students[0].branchId) : '';
  if (!branchId) {
    throw new AppError(400, 'Students in this batch do not have a branch assigned');
  }

  const sectionLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const createdSections: string[] = [];

  for (let i = 0; i < sectionCount; i++) {
    const sectionName = sectionLetters[i] || `S${i + 1}`;
    const sectionStudents = students.slice(i * maxPerSection, (i + 1) * maxPerSection);

    await Section.findOneAndUpdate(
      { collegeId, batchId: data.batchId, branchId, name: sectionName },
      {
        collegeId,
        name: sectionName,
        branchId,
        batchId: data.batchId,
        year: 1,
        semester: 1,
        capacity: maxPerSection,
        studentIds: sectionStudents.map(s => s._id),
      },
      { upsert: true, new: true },
    );
    createdSections.push(sectionName);
  }

  await createAuditLog({
    collegeId,
    entityType: 'Section',
    entityId: data.batchId,
    entityName: `Section formation (${sectionCount} sections)`,
    action: 'create',
    changes: [{ field: 'sections', displayName: 'Sections Formed', oldValue: null, newValue: createdSections }],
    performedBy,
  });

  return { sectionsCreated: sectionCount, sections: createdSections, totalStudents: studentCount };
}

/**
 * 3. Assign faculty to a course offering
 */
export async function assignFacultyToOffering(
  collegeId: string,
  offeringId: string,
  data: { facultyId: string; coFacultyIds?: string[] },
  performedBy: string,
) {
  const offering = await CourseOffering.findOne({ _id: offeringId, collegeId });
  if (!offering) throw new AppError(404, 'Course offering not found');

  const oldFacultyId = offering.facultyId ? String(offering.facultyId) : null;
  offering.facultyId = data.facultyId as any;
  if (data.coFacultyIds) {
    offering.coFacultyIds = data.coFacultyIds as any;
  }
  await offering.save();

  await createAuditLog({
    collegeId,
    entityType: 'CourseOffering',
    entityId: String(offering._id),
    entityName: `Faculty assignment for offering ${String(offering._id)}`,
    action: 'update',
    changes: [{ field: 'facultyId', displayName: 'Faculty', oldValue: oldFacultyId, newValue: data.facultyId }],
    performedBy,
  });

  return offering;
}

/**
 * 4. Optimize elective allocation — AI placeholder: first-preference allocation
 */
export async function optimizeElectiveAllocation(
  collegeId: string,
  data: { semesterId: string; electiveGroupId: string },
  performedBy: string,
) {
  const preferences = await ElectiveAllocation.find({
    collegeId,
    semesterId: data.semesterId,
    electiveGroup: data.electiveGroupId,
    status: 'requested',
  }).sort({ preference: 1 }).lean();

  if (!preferences.length) {
    throw new AppError(404, 'No elective preferences found for this group');
  }

  // Get course capacities from offerings
  const courseIds = [...new Set(preferences.map(p => String(p.courseId)))];
  const offerings = await CourseOffering.find({
    collegeId,
    semesterId: data.semesterId,
    courseId: { $in: courseIds },
  }).lean();

  const capacityMap = new Map<string, number>();
  const allocatedMap = new Map<string, number>();
  for (const o of offerings) {
    capacityMap.set(String(o.courseId), o.maxEnrollment);
    allocatedMap.set(String(o.courseId), 0);
  }

  let allocated = 0;
  let overflow = 0;
  const allocatedStudents = new Set<string>();

  // First pass: allocate first preferences
  for (const pref of preferences) {
    if (pref.preference !== 1) continue;
    const courseKey = String(pref.courseId);
    const current = allocatedMap.get(courseKey) ?? 0;
    const capacity = capacityMap.get(courseKey) ?? 60;

    if (current < capacity) {
      await ElectiveAllocation.updateOne({ _id: pref._id }, { status: 'allocated' });
      allocatedMap.set(courseKey, current + 1);
      allocatedStudents.add(String(pref.studentId));
      allocated++;
    }
  }

  // Second pass: allocate second preferences for unallocated students
  for (const pref of preferences) {
    if (pref.preference !== 2) continue;
    if (allocatedStudents.has(String(pref.studentId))) continue;

    const courseKey = String(pref.courseId);
    const current = allocatedMap.get(courseKey) ?? 0;
    const capacity = capacityMap.get(courseKey) ?? 60;

    if (current < capacity) {
      await ElectiveAllocation.updateOne({ _id: pref._id }, { status: 'allocated' });
      allocatedMap.set(courseKey, current + 1);
      allocatedStudents.add(String(pref.studentId));
      allocated++;
    } else {
      overflow++;
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'ElectiveAllocation',
    entityId: data.electiveGroupId,
    entityName: `Elective optimization for group ${data.electiveGroupId}`,
    action: 'update',
    changes: [{ field: 'allocation', displayName: 'Allocation', oldValue: null, newValue: { allocated, overflow } }],
    performedBy,
  });

  return { allocated, overflow, totalPreferences: preferences.length };
}

/**
 * 5. Finalize elective allocation — mark as confirmed
 */
export async function finalizeElectiveAllocation(
  collegeId: string,
  data: { semesterId: string; electiveGroupId: string },
  performedBy: string,
) {
  const result = await ElectiveAllocation.updateMany(
    { collegeId, semesterId: data.semesterId, electiveGroup: data.electiveGroupId, status: 'allocated' },
    { status: 'finalized' },
  );

  await createAuditLog({
    collegeId,
    entityType: 'ElectiveAllocation',
    entityId: data.electiveGroupId,
    entityName: `Elective finalization for group ${data.electiveGroupId}`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'allocated', newValue: 'finalized' }],
    performedBy,
  });

  return { finalized: result.modifiedCount };
}

/**
 * 6. Detect timetable conflicts — placeholder
 */
export async function detectTimetableConflicts(
  _collegeId: string,
  _timetableId: string,
) {
  // Placeholder: full conflict detection would check room overlaps,
  // faculty double-booking, and student section clashes.
  return { conflicts: [] as string[], hasConflicts: false };
}


// ═══════════════════════════════════════════════════════════════
// §2  Attendance (5 functions)
// ═══════════════════════════════════════════════════════════════

/**
 * 7. Compute attendance summary for a student in a course offering
 */
export async function computeAttendanceSummary(
  collegeId: string,
  studentId: string,
  courseOfferingId: string,
) {
  // The ONE formula (spec §5.4). Unlike updateAttendanceSummary this reader path
  // never sets projectedFinal and never alerts.
  const calc = await courseAttendanceFor(collegeId, studentId, courseOfferingId);
  const offering = await CourseOffering.findOne({ _id: courseOfferingId, collegeId }).select('semesterId');
  const semesterId = offering ? String(offering.semesterId) : '';
  return AttendanceSummary.findOneAndUpdate(
    { collegeId, studentId, courseOfferingId },
    {
      collegeId,
      studentId,
      courseOfferingId,
      semesterId,
      totalClasses: calc.held,
      attended: calc.attended,
      percentage: calc.pct,
      category: attendanceCategory(calc.pct, calc.threshold),
      lastUpdatedAt: new Date(),
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
}

/**
 * 8. Check attendance threshold for exam eligibility
 */
export async function checkAttendanceThreshold(
  collegeId: string,
  studentId: string,
  courseOfferingId: string,
  threshold = 75,
) {
  let summary = await AttendanceSummary.findOne({
    collegeId,
    studentId,
    courseOfferingId,
  }).lean();

  if (!summary) {
    const computed = await computeAttendanceSummary(collegeId, studentId, courseOfferingId);
    return {
      meetsThreshold: (computed.percentage ?? 0) >= threshold,
      percentage: computed.percentage ?? 0,
      threshold,
    };
  }

  return {
    meetsThreshold: (summary.percentage ?? 0) >= threshold,
    percentage: summary.percentage ?? 0,
    threshold,
  };
}

/**
 * 9. Generate attendance alerts for students below threshold
 */
export async function generateAttendanceAlerts(
  collegeId: string,
  courseOfferingId: string,
  performedBy: string,
) {
  const enrollments = await Enrollment.find({
    collegeId,
    courseOfferingId,
    status: 'enrolled',
  }).select('studentId').lean();

  const offering = await CourseOffering.findOne({ _id: courseOfferingId, collegeId }).select('semesterId').lean();
  if (!offering) throw new AppError(404, 'Course offering not found');
  const semesterId = String(offering.semesterId);

  let alertCount = 0;
  for (const enrollment of enrollments) {
    const summary = await computeAttendanceSummary(collegeId, String(enrollment.studentId), courseOfferingId);
    const pct = summary.percentage;

    if (pct !== null && pct < 75) {
      let alertType: string;
      if (pct < 65) alertType = 'detained';
      else if (pct < 75) alertType = 'at_risk';
      else alertType = 'warning';

      await AttendanceAlert.create({
        collegeId,
        studentId: enrollment.studentId,
        courseOfferingId,
        semesterId,
        alertType,
        attendancePercent: pct,
        threshold: 75,
        message: `Attendance is ${pct}% which is below the 75% threshold`,
        isRead: false,
        isNotified: false,
      });
      alertCount++;

      // 008 Phase 1 — report to the CCD engine. We already know this student
      // is below the line; welfare has never been told. Never throws, and is
      // deduped per student per day so re-running this job cannot inflate the
      // compound score.
      await emitRiskSignal(collegeId, {
        studentId: String(enrollment.studentId),
        source: 'M03',
        signalType: 'attendance_drop',
        triggerData: { attendancePercent: pct, threshold: 75, alertType, courseOfferingId },
      });
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'AttendanceAlert',
    entityId: courseOfferingId,
    entityName: `Attendance alerts for offering ${courseOfferingId}`,
    action: 'create',
    changes: [{ field: 'alertCount', displayName: 'Alerts Generated', oldValue: 0, newValue: alertCount }],
    performedBy,
  });

  return { alertCount, totalStudents: enrollments.length };
}


/**
 * 11. Resolve condonation request — converges to session-aware eligibility engine
 * without mutating factual AttendanceSummary rows and derives actor from JWT.
 */
export async function resolveCondonationRequest(
  collegeId: string,
  requestId: string,
  data: { approved: boolean; approvedBy?: string; remarks?: string },
  performedBy: string,
  actorUserId?: string,
  authScope?: AuthScope,
) {
  return reviewSessionCondonation(
    collegeId,
    requestId,
    data.approved ? 'approved' : 'rejected',
    data.remarks,
    { userId: actorUserId, userName: performedBy },
    authScope,
  );
}


// ═══════════════════════════════════════════════════════════════
// §3  CIE & Marks (5 functions)
// ═══════════════════════════════════════════════════════════════

/**
 * 12. Compute CIE for a single student in a course offering
 */
export async function computeCIE(
  collegeId: string,
  data: { courseOfferingId: string; studentId: string },
  _performedBy: string,
) {
  const assessments = await InternalAssessment.find({
    collegeId,
    courseOfferingId: data.courseOfferingId,
  }).lean();

  if (!assessments.length) {
    throw new AppError(404, 'No internal assessments found for this course offering');
  }

  const marks = await InternalMark.find({
    collegeId,
    studentId: data.studentId,
    assessmentId: { $in: assessments.map(a => a._id) },
  }).lean();

  let weightedSum = 0;
  let totalWeightage = 0;
  const breakdown: Array<{ assessmentName: string; marksObtained: number; maxMarks: number; weightage: number; scaledMarks: number }> = [];

  for (const assessment of assessments) {
    const mark = marks.find(m => String(m.assessmentId) === String(assessment._id));
    const obtained = mark ? mark.marksObtained : 0;
    const scaled = assessment.maxMarks > 0
      ? (obtained / assessment.maxMarks) * assessment.weightage
      : 0;

    weightedSum += scaled;
    totalWeightage += assessment.weightage;

    breakdown.push({
      assessmentName: assessment.name,
      marksObtained: obtained,
      maxMarks: assessment.maxMarks,
      weightage: assessment.weightage,
      scaledMarks: Math.round(scaled * 100) / 100,
    });
  }

  const cieMarks = totalWeightage > 0
    ? Math.round((weightedSum / totalWeightage) * 100 * 100) / 100
    : 0;

  return { cieMarks, breakdown };
}

/**
 * 13. Compute CIE for all enrolled students in a course offering
 */
export async function computeBatchCIE(
  collegeId: string,
  courseOfferingId: string,
  performedBy: string,
) {
  const enrollments = await Enrollment.find({
    collegeId,
    courseOfferingId,
    status: 'enrolled',
  }).select('studentId').lean();

  let computed = 0;
  for (const enrollment of enrollments) {
    try {
      await computeCIE(collegeId, { courseOfferingId, studentId: String(enrollment.studentId) }, performedBy);
      computed++;
    } catch {
      // Skip students with no marks
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'InternalMark',
    entityId: courseOfferingId,
    entityName: `Batch CIE computation for offering ${courseOfferingId}`,
    action: 'update',
    changes: [{ field: 'computed', displayName: 'Students Computed', oldValue: 0, newValue: computed }],
    performedBy,
  });

  return { computed, total: enrollments.length };
}

/**
 * 14. Bulk enter external marks
 */
export async function bulkEnterExternalMarks(
  collegeId: string,
  data: { examScheduleId: string; marks: Array<{ studentId: string; marksObtained: number }> },
  performedBy: string,
  actorUserId?: string,
  authScope?: AuthScope,
) {
  await assertStudentsInScope(collegeId, data.marks.map((m) => m.studentId), authScope);
  const schedule = await ExamSchedule.findOne({ _id: data.examScheduleId, collegeId }).lean();
  if (!schedule) throw new AppError(404, 'Exam schedule not found');

  const created: string[] = [];
  const locked = schedule.examType === 'regular' ? await lockedStudentIds(collegeId, String(schedule.semesterId)) : new Set<string>();
  const skippedLocked: string[] = [];
  for (const m of data.marks) {
    if (locked.has(String(m.studentId))) { skippedLocked.push(String(m.studentId)); continue; }
    const markLocked = await ExternalMark.exists({
      collegeId,
      studentId: m.studentId,
      courseId: schedule.courseId,
      semesterId: schedule.semesterId,
      examType: schedule.examType,
      locked: true,
    });
    if (markLocked) { skippedLocked.push(String(m.studentId)); continue; }
    const result = m.marksObtained >= 100 * 0.4 ? 'pass' : 'fail';
    try {
      await ExternalMark.findOneAndUpdate(
        { collegeId, studentId: m.studentId, courseId: schedule.courseId, semesterId: schedule.semesterId, examType: schedule.examType, locked: { $ne: true } },
        {
          $set: {
            collegeId,
            studentId: m.studentId,
            courseId: schedule.courseId,
            semesterId: schedule.semesterId,
            examType: schedule.examType,
            maxMarks: 100,
            marksObtained: m.marksObtained,
            result,
            enteredBy: actorUserId,
            verificationStatus: 'submitted',
          },
          $unset: { verifiedBy: 1, verifiedAt: 1, validatedBy: 1, validatedAt: 1, moderatedMarks: 1, graceMarks: 1, moderationReason: 1 },
        },
        { upsert: true, new: true },
      );
    } catch (err: any) {
      if (err?.code === 11000) {
        skippedLocked.push(String(m.studentId));
        continue;
      }
      throw err;
    }
    created.push(m.studentId);
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExternalMark',
    entityId: data.examScheduleId,
    entityName: `Bulk external marks entry for exam ${data.examScheduleId}`,
    action: 'create',
    changes: [{ field: 'count', displayName: 'Marks Entered', oldValue: 0, newValue: created.length }],
    performedBy,
  });

  if (schedule.examType === 'regular' && created.length > 0) {
    await reopenBoardReviewResults(
      collegeId,
      created.map((studentId) => ({ studentId, semesterId: schedule.semesterId })),
      performedBy,
      'bulk external marks entered',
    );
  }

  return { entered: created.length, skippedLocked };
}




// ═══════════════════════════════════════════════════════════════
// §4  Results & Promotion (6 functions)
// ═══════════════════════════════════════════════════════════════

/**
 * 17. Compute semester results for all students in a programme+semester
 */
export async function computeSemesterResults(
  collegeId: string,
  data: { semesterId: string; programmeId: string },
  performedBy: string,
  authScope?: AuthScope,
) {
  // 012 — one computation: this route keeps its programme filter and response
  // shape but delegates to service.ts (its own 40/60 S–F scale and cgpa = sgpa are gone).
  const programmeStudents = await Student.find({ collegeId, programmeId: data.programmeId, status: 'active' }).select('_id').lean();
  const studentIds = intersectStudentIds(
    programmeStudents.map((st) => String(st._id)),
    await scopedStudentIds(collegeId, authScope),
  ) ?? [];
  const grades = await computeGradesForSemester(collegeId, data.semesterId, performedBy, { studentIds });
  let results: Awaited<ReturnType<typeof computeSemesterResultsAuthoritative>> = { skippedLocked: [], incomplete: [], processed: 0, results: [] };
  try {
    results = await computeSemesterResultsAuthoritative(collegeId, data.semesterId, performedBy, { studentIds });
  } catch (e) {
    if (!(e instanceof AppError && e.statusCode === 404)) throw e; // no grade cards for this programme yet
  }
  const skippedLocked = [...new Set([...grades.skippedLocked, ...results.skippedLocked])];
  return {
    computed: results.processed,
    total: results.processed + results.incomplete.length + skippedLocked.length,
    incomplete: grades.incomplete,
    skippedLocked,
  };
}

/**
 * 18. Publish results
 */
export async function publishResults(
  collegeId: string,
  data: { semesterId: string; programmeId: string; publishedBy: string },
  performedBy: string,
  actor: { role?: string; reason?: string } = {},
) {
  // 012 — publication follows approval (computed → board_review → approved → published)
  // and now honours the programme the caller named.
  const override = overrideReason(actor.role, actor.reason);
  const programmeStudents = await Student.find({ collegeId, programmeId: data.programmeId }).select('_id').lean();
  const result = await SemesterResult.updateMany(
    { collegeId, semesterId: data.semesterId, status: 'approved', studentId: { $in: programmeStudents.map((st) => st._id) } },
    { status: 'published', publishedAt: new Date() },
  );

  await createAuditLog({
    collegeId,
    entityType: 'SemesterResult',
    entityId: data.semesterId,
    entityName: `Results publication for semester ${data.semesterId}`,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Status', oldValue: 'approved', newValue: `published (${result.modifiedCount} records, programme ${data.programmeId})` },
      ...(override ? [{ field: 'override', displayName: 'Administrator override', oldValue: null, newValue: `${actor.role}: ${override}` }] : []),
    ],
    performedBy,
  });

  return { published: result.modifiedCount };
}

/**
 * 19. Promote students based on semester results
 *
 * Task 9 (Fee Configuration): after the promotion decision is recorded,
 * for each student whose decision is `promoted`, call
 * `feePinService.pinYear(studentId, N+1, ...)` so the new year-of-study
 * is bound to its active FeeStructureInstance. If no active structure
 * exists (FeeStructureNotFoundError), the student's promotion still
 * succeeds and is recorded in `deferredPins` on the returned summary —
 * promotion must never fail because Finance hasn't finalised next year's
 * rates (spec §Journey 3 step 5, §EC-5).
 *
 * Idempotency: `feePinService.pinYear` archives any existing active pin
 * for the same `(studentId, yearOfStudy)` and pushes a fresh one. So
 * re-running promotion against the same batch is safe — the net effect
 * is "the latest pin wins; prior pin is archived". Operators re-running
 * promotion should be aware that they will generate a new pin + new
 * commitment sheet for each re-run even if the target FeeStructureInstance
 * is unchanged.
 *
 * academicYearId source (OQ-7): derived from the supplied `semesterId` →
 * `Semester.academicYearId`. This is the academic year the promotion
 * workflow is operating within; callers needing precise control over the
 * target academic year (e.g. explicit Y_N+1 mapping) should instead use
 * a dedicated admin promotion endpoint that supplies it directly. Batch
 * has no `academicYearId` field so this is the closest deterministic
 * context available. Documented in spec changelog OQ-7.
 */
export async function promoteStudents(
  collegeId: string,
  data: { semesterId: string; programmeId: string },
  performedBy: string,
  authScope?: AuthScope,
) {
  // 012 — promotion (and the fee pins it writes) acts on official results only;
  // results still computed or in review are counted and reported, never acted on.
  const results = await SemesterResult.find({
    collegeId,
    semesterId: data.semesterId,
    status: 'published',
  }).lean();

  // Filter by programme (and caller's department/assigned scope if narrowed)
  const programmeStudents = await Student.find({
    collegeId,
    programmeId: data.programmeId,
    status: 'active',
  }).select('_id').lean();
  const scopedIds = intersectStudentIds(
    programmeStudents.map((s) => String(s._id)),
    await scopedStudentIds(collegeId, authScope),
  ) ?? [];
  const programmeStudentIds = new Set(scopedIds);

  // Derive the academic year from the semester being promoted. If the
  // semester record is missing, we fall back to `undefined` — the pin
  // service will return FeeStructureNotFoundError with academicYear=
  // <unknown> and every pin attempt will be deferred (which is the
  // safe outcome).
  const semester = await Semester.findOne({ _id: data.semesterId, collegeId })
    .select('academicYearId').lean();
  const targetAcademicYearId = semester?.academicYearId
    ? String(semester.academicYearId)
    : undefined;

  let promoted = 0;
  let detained = 0;
  let yearBack = 0;
  const deferredPins: Array<{ studentId: string; reason: string; targetYear: number }> = [];

  // Track promoted students + their source yearOfStudy so we can pin
  // Year-N+1 after decisions are written.
  const promotedQueue: Array<{ studentId: string; newYearOfStudy: number }> = [];

  for (const r of results) {
    if (!programmeStudentIds.has(String(r.studentId))) continue;

    let decision: string;
    let reason: string;

    // Per-student year-of-study via the canonical T20 helper (OQ-11).
    // academicYearId = finishing semester's AY (OQ-16 convention). If
    // the helper cannot resolve (batch missing on pre-T20 data) we
    // default to 1 so the promotion workflow does not block — the
    // downstream pin lookup will still use the correct AY.
    let fromYear = 1;
    try {
      const resolved = await resolveStudentYearOfStudy(String(r.studentId), {
        academicYearId: targetAcademicYearId,
      });
      fromYear = resolved.yearOfStudy;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(
        `[promote] year-of-study resolution failed for student=${String(
          r.studentId,
        )}; defaulting to 1. reason=${err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    if (r.backlogs === 0 && r.sgpa >= 5.0) {
      decision = 'promoted';
      reason = 'All courses cleared with SGPA >= 5.0';
      promoted++;
      promotedQueue.push({ studentId: String(r.studentId), newYearOfStudy: fromYear + 1 });
    } else if (r.backlogs > 0 && r.backlogs <= 4) {
      decision = 'detained';
      reason = `${r.backlogs} backlog(s) pending`;
      detained++;
    } else {
      decision = 'year_back';
      reason = r.sgpa < 5.0 ? `SGPA ${r.sgpa} below minimum 5.0` : `${r.backlogs} backlogs exceed limit`;
      yearBack++;
    }

    await PromotionDecision.findOneAndUpdate(
      { collegeId, studentId: r.studentId, academicYearId: data.semesterId },
      {
        collegeId,
        studentId: r.studentId,
        academicYearId: data.semesterId,
        fromYear,
        decision,
        reason,
        totalBacklogs: r.backlogs,
      },
      { upsert: true, new: true },
    );
  }

  // Pin Year N+1 for every promoted student. `detained` / `year_back`
  // students intentionally receive no pin call — their existing pin
  // (for the current year) continues to apply (§Journey 5).
  for (const { studentId, newYearOfStudy } of promotedQueue) {
    try {
      await feePinService.pinYear(studentId, newYearOfStudy, {
        pinnedBy: 'system:promotion',
        reason: 'initial',
        academicYearId: targetAcademicYearId,
        enqueueCommitmentSheet: true,
      });
    } catch (err) {
      if (err instanceof FeeStructureNotFoundError) {
        deferredPins.push({
          studentId,
          reason: err.message,
          targetYear: newYearOfStudy,
        });
      } else {
        // Unexpected failure — do not silently swallow. Surface it so
        // the caller's transaction / retry logic can react.
        throw err;
      }
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'PromotionDecision',
    entityId: data.semesterId,
    entityName: `Student promotions for semester ${data.semesterId}`,
    action: 'create',
    changes: [{ field: 'promotions', displayName: 'Promotions', oldValue: null, newValue: { promoted, detained, yearBack, deferred: deferredPins.length } }],
    performedBy,
  });

  const skippedUnpublished = await SemesterResult.countDocuments({
    collegeId,
    semesterId: data.semesterId,
    status: { $ne: 'published' },
    studentId: { $in: [...programmeStudentIds] },
  });
  return { promoted, detained, yearBack, deferredPins, skippedUnpublished };
}

/**
 * 20. Register a backlog
 */
export async function registerBacklog(
  collegeId: string,
  data: { studentId: string; courseOfferingId: string; semesterId: string; examType?: string },
  performedBy: string,
) {
  const offering = await CourseOffering.findOne({ _id: data.courseOfferingId, collegeId }).lean();
  if (!offering) throw new AppError(404, 'Course offering not found');

  const backlog = await Backlog.create({
    collegeId,
    studentId: data.studentId,
    courseId: offering.courseId,
    semesterId: data.semesterId,
    originalExamType: data.examType ?? 'regular',
    attempts: 1,
    currentStatus: 'registered_for_supplementary',
  });

  await emitRiskSignal(collegeId, {
    studentId: data.studentId,
    source: 'M03',
    signalType: 'backlog_accumulation',
    triggerData: {
      backlogId: String(backlog._id),
      courseId: String(offering.courseId),
      semesterId: data.semesterId,
      examType: data.examType ?? 'regular',
    },
  });

  await createAuditLog({
    collegeId,
    entityType: 'Backlog',
    entityId: String(backlog._id),
    entityName: `Backlog registration for student ${data.studentId}`,
    action: 'create',
    changes: [{ field: 'status', displayName: 'Status', oldValue: null, newValue: 'registered_for_supplementary' }],
    performedBy,
  });

  return backlog;
}




// ═══════════════════════════════════════════════════════════════
// §5  Exam Management (4 functions)
// ═══════════════════════════════════════════════════════════════

/**
 * 23. Check hall ticket eligibility (internal/unit helper; HTTP routes require examSessionId)
 */
export async function checkHallTicketEligibility(
  collegeId: string,
  studentId: string,
  semesterId: string,
) {
  const reasons: string[] = [];

  const enrollments = await Enrollment.find({
    collegeId,
    studentId,
    semesterId,
    status: 'enrolled',
  }).lean();

  for (const enrollment of enrollments) {
    const summary = await AttendanceSummary.findOne({
      collegeId,
      studentId,
      courseOfferingId: enrollment.courseOfferingId,
    }).lean();

    if (summary && summary.percentage !== null && summary.percentage < 75) {
      const condonation = await CondonationRequest.findOne({
        collegeId,
        studentId,
        courseOfferingId: enrollment.courseOfferingId,
        status: 'approved',
      }).lean();

      if (!condonation) {
        reasons.push(`Attendance below 75% (${summary.percentage}%) in course offering ${String(enrollment.courseOfferingId)}`);
      }
    }
  }

  const financialHold = await FinancialHold.findOne({
    collegeId,
    studentId,
    holdStatus: 'active',
    holdType: { $in: ['exam_debarment', 'full_clearance_block'] },
  }).lean();

  if (financialHold) {
    reasons.push('Active financial hold prevents exam eligibility');
  }

  return {
    eligible: reasons.length === 0,
    reasons,
  };
}


/**
 * 25. Generate seating plan — AI placeholder
 */
export async function generateSeatingPlan(
  collegeId: string,
  examScheduleId: string,
  data: { venues: string[]; studentsPerRoom?: number },
  performedBy: string,
  actorPersonId?: string,
) {
  const schedule = await ExamSchedule.findOne({ _id: examScheduleId, collegeId }).lean();
  if (!schedule) throw new AppError(404, 'Exam schedule not found');

  const studentsPerRoom = data.studentsPerRoom ?? 30;

  // Get registered students
  const registrations = await ExamRegistration.find({
    collegeId,
    semesterId: schedule.semesterId,
    status: { $in: ['registered', 'approved'] },
  }).select('studentId _id').lean();

  let studentIndex = 0;
  for (const venue of data.venues) {
    const assignments: Array<{ seatNumber: string; studentId: any; examRegistrationId: any }> = [];
    for (let seat = 1; seat <= studentsPerRoom && studentIndex < registrations.length; seat++) {
      const reg = registrations[studentIndex]!;
      assignments.push({
        seatNumber: `${venue}-${String(seat).padStart(3, '0')}`,
        studentId: reg.studentId,
        examRegistrationId: reg._id,
      });
      studentIndex++;
    }

    if (assignments.length > 0) {
      await SeatingPlan.create({
        collegeId,
        examScheduleId,
        roomName: venue,
        capacity: studentsPerRoom,
        assignments,
        status: 'draft',
        generatedBy: actorPersonId,
      });
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'SeatingPlan',
    entityId: examScheduleId,
    entityName: `Seating plan for exam ${examScheduleId}`,
    action: 'create',
    changes: [{ field: 'venues', displayName: 'Venues', oldValue: null, newValue: data.venues }],
    performedBy,
  });

  return { seatedStudents: studentIndex, totalVenues: data.venues.length };
}

/**
 * 26. Assign invigilation duty
 */
export async function assignInvigilationDuty(
  collegeId: string,
  examScheduleId: string,
  data: { facultyIds: string[] },
  performedBy: string,
  actorPersonId?: string,
) {
  const schedule = await ExamSchedule.findOne({ _id: examScheduleId, collegeId }).lean();
  if (!schedule) throw new AppError(404, 'Exam schedule not found');

  // Get seating plans to know the rooms
  const seatingPlans = await SeatingPlan.find({ collegeId, examScheduleId }).lean();
  const rooms = seatingPlans.map(sp => sp.roomName);

  const duties: Array<{ facultyId: any; roomName: string; role: string }> = [];
  for (let i = 0; i < data.facultyIds.length; i++) {
    const room = rooms[i % rooms.length] ?? `Room-${i + 1}`;
    duties.push({
      facultyId: data.facultyIds[i] as any,
      roomName: room,
      role: i === 0 ? 'chief' : 'assistant',
    });
  }

  const roster = await InvigilationRoster.create({
    collegeId,
    examScheduleId,
    duties,
    status: 'draft',
    generatedBy: actorPersonId,
  });

  await createAuditLog({
    collegeId,
    entityType: 'InvigilationRoster',
    entityId: String(roster._id),
    entityName: `Invigilation roster for exam ${examScheduleId}`,
    action: 'create',
    changes: [{ field: 'duties', displayName: 'Duties Assigned', oldValue: 0, newValue: duties.length }],
    performedBy,
  });

  return roster;
}


// ═══════════════════════════════════════════════════════════════
// §6  OBE — Outcome-Based Education (4 functions)
// ═══════════════════════════════════════════════════════════════

/**
 * 27. Compute CO attainment for a course offering
 */
export async function computeCOAttainment(
  collegeId: string,
  data: { courseOfferingId: string; semesterId: string; threshold?: number },
  performedBy: string,
) {
  const threshold = data.threshold ?? 50;

  const offering = await CourseOffering.findOne({ _id: data.courseOfferingId, collegeId }).lean();
  if (!offering) throw new AppError(404, 'Course offering not found');

  // Get COs mapped to this course
  const cos = await CourseOutcome.find({ collegeId, courseId: offering.courseId }).lean();
  if (!cos.length) throw new AppError(404, 'No course outcomes found for this course');

  // Get enrolled students
  const enrollments = await Enrollment.find({
    collegeId,
    courseOfferingId: data.courseOfferingId,
    status: { $in: ['enrolled', 'completed'] },
  }).lean();
  const totalStudents = enrollments.length;

  if (totalStudents === 0) throw new AppError(400, 'No students enrolled in this course offering');

  // Get assessments with CO mappings
  const assessments = await InternalAssessment.find({
    collegeId,
    courseOfferingId: data.courseOfferingId,
  }).lean();

  const results: Array<{ coCode: string; attainment: number }> = [];

  for (const co of cos) {
    // Find assessments that map to this CO
    const relevantAssessments = assessments.filter(a =>
      a.coMappings?.some(m => m.coCode === co.code),
    );

    if (relevantAssessments.length === 0) {
      await COAttainmentRecord.findOneAndUpdate(
        { collegeId, courseOfferingId: data.courseOfferingId, coCode: co.code },
        {
          collegeId,
          courseOfferingId: data.courseOfferingId,
          semesterId: data.semesterId,
          coCode: co.code,
          directAttainment: 0,
          indirectAttainment: 0,
          overallAttainment: 0,
          attainmentLevel: 0,
          threshold,
          studentsAboveThreshold: 0,
          totalStudents,
        },
        { upsert: true, new: true },
      );
      results.push({ coCode: co.code, attainment: 0 });
      continue;
    }

    // Count students scoring above threshold in relevant assessments
    let studentsAbove = 0;
    for (const enrollment of enrollments) {
      const studentMarks = await InternalMark.find({
        collegeId,
        studentId: enrollment.studentId,
        assessmentId: { $in: relevantAssessments.map(a => a._id) },
      }).lean();

      const avgPercent = relevantAssessments.length > 0
        ? studentMarks.reduce((sum, m) => {
          const assess = relevantAssessments.find(a => String(a._id) === String(m.assessmentId));
          return sum + (assess && assess.maxMarks > 0 ? (m.marksObtained / assess.maxMarks) * 100 : 0);
        }, 0) / relevantAssessments.length
        : 0;

      if (avgPercent >= threshold) studentsAbove++;
    }

    const directAttainment = Math.round((studentsAbove / totalStudents) * 100 * 100) / 100;
    const attainmentLevel = directAttainment >= 70 ? 3 : directAttainment >= 50 ? 2 : directAttainment >= 30 ? 1 : 0;

    await COAttainmentRecord.findOneAndUpdate(
      { collegeId, courseOfferingId: data.courseOfferingId, coCode: co.code },
      {
        collegeId,
        courseOfferingId: data.courseOfferingId,
        semesterId: data.semesterId,
        coCode: co.code,
        directAttainment,
        indirectAttainment: 0, // Indirect requires survey data
        overallAttainment: directAttainment, // Direct only for now
        attainmentLevel,
        threshold,
        studentsAboveThreshold: studentsAbove,
        totalStudents,
      },
      { upsert: true, new: true },
    );

    results.push({ coCode: co.code, attainment: directAttainment });
  }

  await createAuditLog({
    collegeId,
    entityType: 'COAttainmentRecord',
    entityId: data.courseOfferingId,
    entityName: `CO attainment for offering ${data.courseOfferingId}`,
    action: 'create',
    changes: [{ field: 'cos', displayName: 'COs Computed', oldValue: 0, newValue: results.length }],
    performedBy,
  });

  return { coAttainments: results, totalCOs: cos.length };
}

/**
 * 28. Aggregate PO attainment from COs
 */
export async function aggregatePOAttainment(
  collegeId: string,
  data: { programmeId: string; semesterId: string },
  performedBy: string,
) {
  // Get all CO attainment records for the semester
  const coRecords = await COAttainmentRecord.find({
    collegeId,
    semesterId: data.semesterId,
  }).lean();

  if (!coRecords.length) throw new AppError(404, 'No CO attainment records found for this semester');

  // Get all course outcomes with PO mappings for courses in the programme
  const offerings = await CourseOffering.find({
    collegeId,
    semesterId: data.semesterId,
  }).lean();

  const courseIds = offerings.map(o => o.courseId);
  const courseOutcomes = await CourseOutcome.find({
    collegeId,
    courseId: { $in: courseIds },
  }).lean();

  // Build PO -> CO contributions map
  const poContributions = new Map<string, Array<{ coCode: string; courseOfferingId: string; coAttainment: number; mappingLevel: number }>>();

  for (const co of courseOutcomes) {
    const coRecord = coRecords.find(r => r.coCode === co.code);
    if (!coRecord) continue;

    for (const poMapping of (co.poMappings ?? [])) {
      if (!poContributions.has(poMapping.poCode)) {
        poContributions.set(poMapping.poCode, []);
      }
      poContributions.get(poMapping.poCode)!.push({
        coCode: co.code,
        courseOfferingId: String(coRecord.courseOfferingId),
        coAttainment: coRecord.overallAttainment,
        mappingLevel: poMapping.level,
      });
    }
  }

  const results: Array<{ poCode: string; attainment: number }> = [];

  for (const [poCode, contributions] of poContributions) {
    // Weighted average: sum(attainment * mappingLevel) / sum(mappingLevel)
    let weightedSum = 0;
    let totalWeight = 0;
    for (const c of contributions) {
      weightedSum += c.coAttainment * c.mappingLevel;
      totalWeight += c.mappingLevel;
    }
    const attainment = totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 100) / 100 : 0;
    const attainmentLevel = attainment >= 70 ? 3 : attainment >= 50 ? 2 : attainment >= 30 ? 1 : 0;

    await POAttainmentRecord.findOneAndUpdate(
      { collegeId, programmeId: data.programmeId, semesterId: data.semesterId, poCode },
      {
        collegeId,
        programmeId: data.programmeId,
        semesterId: data.semesterId,
        poCode,
        attainment,
        attainmentLevel,
        contributingCOs: contributions,
      },
      { upsert: true, new: true },
    );

    results.push({ poCode, attainment });
  }

  await createAuditLog({
    collegeId,
    entityType: 'POAttainmentRecord',
    entityId: data.programmeId,
    entityName: `PO attainment for programme ${data.programmeId}`,
    action: 'create',
    changes: [{ field: 'pos', displayName: 'POs Computed', oldValue: 0, newValue: results.length }],
    performedBy,
  });

  return { poAttainments: results, totalPOs: results.length };
}

/**
 * 29. Compute programme health metrics
 */
export async function computeProgrammeHealth(
  collegeId: string,
  data: { programmeId: string; semesterId: string },
  performedBy: string,
) {
  // Pass rate
  const totalResults = await SemesterResult.countDocuments({
    collegeId,
    semesterId: data.semesterId,
  });
  const passResults = await SemesterResult.countDocuments({
    collegeId,
    semesterId: data.semesterId,
    result: 'pass',
  });
  const passRate = totalResults > 0 ? Math.round((passResults / totalResults) * 100 * 100) / 100 : 0;

  // Avg SGPA
  const sgpaAgg = await SemesterResult.aggregate([
    { $match: { collegeId: { $exists: true }, semesterId: data.semesterId } },
    { $group: { _id: null, avgSgpa: { $avg: '$sgpa' } } },
  ]);
  const avgSGPA = sgpaAgg.length > 0 ? Math.round((sgpaAgg[0]?.avgSgpa ?? 0) * 100) / 100 : 0;

  // CO attainment avg
  const coAgg = await COAttainmentRecord.aggregate([
    { $match: { collegeId: { $exists: true }, semesterId: data.semesterId } },
    { $group: { _id: null, avg: { $avg: '$overallAttainment' } } },
  ]);
  const coAttainmentAvg = coAgg.length > 0 ? Math.round((coAgg[0]?.avg ?? 0) * 100) / 100 : 0;

  // PO attainment avg
  const poAgg = await POAttainmentRecord.aggregate([
    { $match: { collegeId: { $exists: true }, programmeId: data.programmeId, semesterId: data.semesterId } },
    { $group: { _id: null, avg: { $avg: '$attainment' } } },
  ]);
  const poAttainmentAvg = poAgg.length > 0 ? Math.round((poAgg[0]?.avg ?? 0) * 100) / 100 : 0;

  // Backlog rate
  const backlogStudents = await SemesterResult.countDocuments({
    collegeId,
    semesterId: data.semesterId,
    backlogs: { $gt: 0 },
  });
  const backlogRatio = totalResults > 0 ? Math.round((backlogStudents / totalResults) * 100 * 100) / 100 : 0;

  // Attendance avg
  const attendanceAgg = await AttendanceSummary.aggregate([
    { $match: { collegeId: { $exists: true }, semesterId: data.semesterId } },
    { $group: { _id: null, avg: { $avg: '$percentage' } } },
  ]);
  const attendanceAvg = attendanceAgg.length > 0 ? Math.round((attendanceAgg[0]?.avg ?? 0) * 100) / 100 : 0;

  const metrics = await ProgrammeHealthMetrics.findOneAndUpdate(
    { collegeId, programmeId: data.programmeId, semesterId: data.semesterId },
    {
      collegeId,
      programmeId: data.programmeId,
      semesterId: data.semesterId,
      passRate,
      avgCGPA: avgSGPA,
      backlogRatio,
      attendanceAvg,
      coAttainmentAvg,
      poAttainmentAvg,
      syllabusCompletion: 0, // Requires LessonPlan data per programme
      feedbackAvg: 0, // Requires CourseFeedback aggregation
    },
    { upsert: true, new: true },
  );

  await createAuditLog({
    collegeId,
    entityType: 'ProgrammeHealthMetrics',
    entityId: data.programmeId,
    entityName: `Programme health for ${data.programmeId}`,
    action: 'update',
    changes: [{ field: 'metrics', displayName: 'Health Metrics', oldValue: null, newValue: { passRate, avgSGPA, backlogRatio } }],
    performedBy,
  });

  return metrics;
}

/**
 * 30. Create attainment run record
 */
export async function createAttainmentRun(
  collegeId: string,
  data: { semesterId: string; programmeId: string; runType: string },
  performedBy: string,
) {
  const run = await AttainmentRun.create({
    collegeId,
    semesterId: data.semesterId,
    runType: data.runType,
    status: 'running',
    triggeredBy: performedBy,
    startedAt: new Date(),
  });

  await createAuditLog({
    collegeId,
    entityType: 'AttainmentRun',
    entityId: String(run._id),
    entityName: `Attainment run (${data.runType}) for semester ${data.semesterId}`,
    action: 'create',
    changes: [{ field: 'status', displayName: 'Status', oldValue: null, newValue: 'running' }],
    performedBy,
  });

  return run;
}


// ═══════════════════════════════════════════════════════════════
// §7  Cross-module reads (5 helper functions)
// ═══════════════════════════════════════════════════════════════

/**
 * 31. Get student attendance report for all courses in a semester
 */
export async function getStudentAttendanceReport(
  collegeId: string,
  studentId: string,
  semesterId: string,
  authScope?: AuthScope,
) {
  await assertStudentVisible(collegeId, studentId, authScope);
  const summaries = await AttendanceSummary.find({
    collegeId,
    studentId,
    semesterId,
  }).populate('courseOfferingId').lean();

  return summaries;
}

/**
 * 32. Get student academic summary — all semester results + CGPA
 */
export async function getStudentAcademicSummary(
  collegeId: string,
  studentId: string,
  authScope?: AuthScope,
) {
  await assertStudentVisible(collegeId, studentId, authScope);
  const semesterResults = await SemesterResult.find({
    collegeId,
    studentId,
    ...(isSelfScoped(authScope) ? { status: 'published' } : {}),
  }).sort({ createdAt: 1 }).lean();

  let totalCredits = 0;
  let totalWeightedGP = 0;
  const backlogs = await Backlog.countDocuments({
    collegeId,
    studentId,
    currentStatus: { $ne: 'cleared' },
    // 012 — self scope: only backlogs of published semesters are official.
    ...(isSelfScoped(authScope) ? { semesterId: { $in: semesterResults.map((r) => r.semesterId) } } : {}),
  });

  for (const r of semesterResults) {
    totalCredits += r.totalCreditsEarned;
    totalWeightedGP += r.sgpa * r.totalCreditsRegistered;
  }

  const totalRegistered = semesterResults.reduce((s, r) => s + r.totalCreditsRegistered, 0);
  const cgpa = totalRegistered > 0
    ? Math.round((totalWeightedGP / totalRegistered) * 100) / 100
    : 0;

  return {
    semesterResults,
    cgpa,
    totalCredits,
    backlogs,
  };
}

/**
 * 33. Get course delivery progress (lesson plan completion)
 */
export async function getCourseDeliveryProgress(
  collegeId: string,
  courseOfferingId: string,
) {
  const total = await LessonPlan.countDocuments({ collegeId, courseOfferingId });
  const completed = await LessonPlan.countDocuments({ collegeId, courseOfferingId, status: 'completed' });
  const percentage = total > 0 ? Math.round((completed / total) * 100 * 100) / 100 : 0;

  return { total, completed, percentage };
}

/**
 * 34. Get exam calendar for a semester
 */
export async function getExamCalendar(
  collegeId: string,
  semesterId: string,
  authScope?: AuthScope,
) {
  const filter: Record<string, unknown> = { collegeId, semesterId };
  if (isSelfScoped(authScope)) {
    filter.status = 'scheduled';
  }
  const schedules = await ExamSchedule.find(filter).sort({ date: 1 }).populate('courseId').lean();

  return schedules;
}

/**
 * 35. Get semester enrollment count
 */
export async function getSemesterEnrollmentCount(
  collegeId: string,
  semesterId: string,
  programmeId?: string,
) {
  if (programmeId) {
    // Find students in the programme first
    const students = await Student.find({
      collegeId,
      programmeId,
      status: 'active',
    }).select('_id').lean();

    const studentIds = students.map(s => s._id);

    return Enrollment.countDocuments({
      collegeId,
      semesterId,
      studentId: { $in: studentIds },
      status: 'enrolled',
    });
  }

  return Enrollment.countDocuments({
    collegeId,
    semesterId,
    status: 'enrolled',
  });
}
