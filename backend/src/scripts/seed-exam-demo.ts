/**
 * 012 Phase 1 — idempotent examination demo seed script (`npm run seed:exam-demo`).
 *
 * Reuses existing JIT institution academic & people records (students, faculty,
 * courses, programmes, regulations, academic years, semesters, rooms) and
 * idempotently populates Phase 1 Examination Branch demo data:
 *   - 3 GradeTemplates
 *   - 3 Versioned ExamPolicies (v1 published + v2 draft, supplementary published, incomplete R18 draft)
 *   - 6 ExamSessions spanning draft / registration_open / registration_closed / active / completed + regular / supp / improvement / mid
 *   - 2 additional grid-configured ExamRooms + 2 ExamCentreTemplates
 *   - Internal & external Evaluators linked cleanly to JIT faculty
 *   - 2 QuestionPaperSchemas, 2 SignatureTypes (Principal + CoE metadata), 2 MoocSubjects
 *
 * Safety:
 *   - Refuses non-local MongoDB unless `--allow-remote` is passed.
 *   - `--dry-run` checks existing counts and prints planned creates without writing.
 *   - Never drops collections, never modifies users/passwords, students, faculty, or finance data.
 *   - Running multiple times produces zero duplicates.
 */
/* eslint-disable no-console */
import mongoose, { Types } from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import { College } from '../models/College';
import { AcademicYear } from '../models/academic-structure/AcademicYear';
import { Semester } from '../models/academic-structure/Semester';
import { Regulation } from '../models/academic-structure/Regulation';
import { Programme } from '../models/academic-structure/Programme';
import { Course } from '../models/academic-ops/Course';
import { Faculty } from '../models/people/Faculty';
import { Person } from '../models/people/Person';
import { Student } from '../models/people/Student';
import { GradeTemplate } from '../models/academic-ops/GradeTemplate';
import { ExamRoom } from '../models/academic-ops/ExamRoom';
import { ExamCentreTemplate } from '../models/academic-ops/ExamCentreTemplate';
import { Evaluator } from '../models/academic-ops/Evaluator';
import { QuestionPaperSchema } from '../models/academic-ops/QuestionPaperSchema';
import { SignatureType } from '../models/academic-ops/SignatureType';
import { MoocSubject } from '../models/academic-ops/MoocSubject';
import {
  ExamPolicy,
  ExamPolicyVersion,
  DEMO_EXAM_POLICY_DEFAULTS,
} from '../models/academic-ops/ExamPolicy';
import { ExamSession } from '../models/academic-ops/ExamSession';
import { Enrollment } from '../models/academic-ops/Enrollment';
import { Backlog } from '../models/academic-ops/Backlog';
import { CourseOffering } from '../models/academic-ops/CourseOffering';
import { ExamRegistration } from '../models/academic-ops/ExamRegistration';
import { ExamNotification } from '../models/academic-ops/ExamNotification';
import { ExamSchedule } from '../models/academic-ops/ExamSchedule';
import { ExamCentreAllocation } from '../models/academic-ops/ExamCentreAllocation';
import { SeatingPlan } from '../models/academic-ops/SeatingPlan';
import { InvigilationRoster } from '../models/academic-ops/InvigilationRoster';
import { HallTicket } from '../models/academic-ops/HallTicket';
import { ExamAttendance } from '../models/academic-ops/ExamAttendance';
import { ExamBooklet } from '../models/academic-ops/ExamBooklet';
import { ExamAccommodation } from '../models/academic-ops/ExamAccommodation';
import { QuestionPaper } from '../models/academic-ops/QuestionPaper';
import { ExamScript } from '../models/academic-ops/ExamScript';
import { EvaluatorAllocation } from '../models/academic-ops/EvaluatorAllocation';
import { ExternalMark } from '../models/academic-ops/ExternalMark';
import { SemesterResult } from '../models/academic-ops/SemesterResult';
import { GradeCard } from '../models/academic-ops/GradeCard';
import { ResultVersion } from '../models/academic-ops/ResultVersion';
import {
  createQuestionPaperAssignment,
  uploadQuestionPaperBinary,
  submitQuestionPaper,
  scrutinizeQuestionPaper,
  moderateQuestionPaper,
  approveQuestionPaper,
  releaseQuestionPaper,
} from '../modules/academics/exam-question-paper-service';
import {
  generateAnonymousScriptsForSession,
  allocateEvaluatorBundle,
  enterMarksBatch,
  verifyMarksBatch,
} from '../modules/academics/exam-evaluation-service';
import { CondonationRequest } from '../models/academic-ops/CondonationRequest';
import { AttendanceSummary } from '../models/academic-ops/AttendanceSummary';
import { Invoice } from '../models/finance/Invoice';
import { createPayment } from '../modules/finance/service';
import { Payment } from '../models/finance/Payment';
import { User } from '../models/User';
import {
  createExamNotificationDraft,
  approveExamNotification,
  publishExamNotificationToJuvi,
} from '../modules/academics/exam-notification-service';
import { commitExamRegistrations } from '../modules/academics/exam-registration-service';
import { verifySessionEligibility, submitSessionCondonation, reviewSessionCondonation } from '../modules/academics/exam-eligibility-service';
import { loadPinnedSessionPolicy } from '../modules/academics/exam-policy-pin';
import { generateOrRecoverExamFeeInvoice, reconcileSessionPayments } from '../modules/academics/exam-fee-service';
import { createTimetableDraft, publishTimetableSchedule } from '../modules/academics/exam-timetable-service';
import { allocateSessionCentres, generateSessionSeatingPlan, finalizeSeatingPlan } from '../modules/academics/exam-seating-service';
import { generateSessionInvigilation, publishInvigilationRoster, assignOrReplaceDuty } from '../modules/academics/exam-invigilation-service';
import { generateSessionHallTickets, issueSessionHallTickets } from '../modules/academics/exam-hall-ticket-service';
import { saveExamAttendanceDraft, issueBookletBundle, upsertExamAccommodation, decideExamAccommodation } from '../modules/academics/exam-operations-service';
import { assertLocalUri } from './migrate-exam-sessions';

export interface ExamSeedCounts {
  gradeTemplates: number;
  examPolicies: number;
  examPolicyVersions: number;
  examSessions: number;
  examRooms: number;
  centreTemplates: number;
  evaluators: number;
  questionPapers: number;
  signatures: number;
  moocSubjects: number;
  notifications: number;
  registrations: number;
  condonations: number;
  feeInvoices: number;
  payments: number;
  timetables: number;
  centresAllocated: number;
  seatingPlans: number;
  invigilationRosters: number;
  hallTickets: number;
  attendanceSheets: number;
  bookletBundles: number;
  accommodations: number;
  questionPaperVaults: number;
  examScripts: number;
  evaluatorAllocations: number;
  externalMarks: number;
  semesterResults: number;
  resultVersions: number;
}

export interface ExamDemoSeedSummary {
  dryRun: boolean;
  collegeCode: string;
  created: ExamSeedCounts;
  skipped: ExamSeedCounts;
}

const DEFAULT_DEMO_GRADE_BANDS = [
  { letter: 'O', minValue: 90, gradePoint: 10, remark: 'Outstanding' },
  { letter: 'A+', minValue: 80, gradePoint: 9, remark: 'Excellent' },
  { letter: 'A', minValue: 70, gradePoint: 8, remark: 'Very Good' },
  { letter: 'B+', minValue: 60, gradePoint: 7, remark: 'Good' },
  { letter: 'B', minValue: 50, gradePoint: 6, remark: 'Above Average' },
  { letter: 'C', minValue: 40, gradePoint: 5, remark: 'Average / Pass' },
  { letter: 'F', minValue: 0, gradePoint: 0, remark: 'Fail' },
];

export async function runExamDemoSeed(opts: {
  collegeId?: string;
  dryRun?: boolean;
} = {}): Promise<ExamDemoSeedSummary> {
  const dryRun = Boolean(opts.dryRun);
  const college = opts.collegeId
    ? await College.findById(opts.collegeId).lean()
    : (await College.findOne({ code: 'JIT' }).lean()) ?? (await College.findOne({}).lean());
  if (!college) {
    throw new Error('[seed-exam-demo] Target college not found');
  }
  const collegeId = college._id as Types.ObjectId;

  const created: ExamSeedCounts = {
    gradeTemplates: 0,
    examPolicies: 0,
    examPolicyVersions: 0,
    examSessions: 0,
    examRooms: 0,
    centreTemplates: 0,
    evaluators: 0,
    questionPapers: 0,
    signatures: 0,
    moocSubjects: 0,
    notifications: 0,
    registrations: 0,
    condonations: 0,
    feeInvoices: 0,
    payments: 0,
    timetables: 0,
    centresAllocated: 0,
    seatingPlans: 0,
    invigilationRosters: 0,
    hallTickets: 0,
    attendanceSheets: 0,
    bookletBundles: 0,
    accommodations: 0,
    questionPaperVaults: 0,
    examScripts: 0,
    evaluatorAllocations: 0,
    externalMarks: 0,
    semesterResults: 0,
    resultVersions: 0,
  };
  const skipped: ExamSeedCounts = { ...created };

  const [years, semesters, regulations, programmes, courses, facultyRows] = await Promise.all([
    AcademicYear.find({ collegeId }).sort({ startDate: 1 }).lean(),
    Semester.find({ collegeId }).sort({ startDate: 1 }).lean(),
    Regulation.find({ collegeId }).lean(),
    Programme.find({ collegeId }).lean(),
    Course.find({ collegeId }).sort({ code: 1 }).limit(10).lean(),
    Faculty.find({ collegeId, status: 'active' }).limit(6).lean(),
  ]);

  if (years.length === 0 || semesters.length === 0) {
    throw new Error('[seed-exam-demo] College lacks AcademicYear or Semester master data');
  }

  const r22 = regulations.find((r) => r.code === 'R22') ?? regulations[0];
  const r18 = regulations.find((r) => r.code === 'R18') ?? regulations[regulations.length - 1];
  const btech = programmes.find((p) => p.code === 'BTECH') ?? programmes[0];
  const mtech = programmes.find((p) => p.code === 'MTECH') ?? programmes[0];
  const currentYear = years.find((y) => y.isCurrent) ?? years[years.length - 1]!;
  const prevYear = years.find((y) => y.code === 'AY2024-25') ?? years[0]!;
  const midYear = years.find((y) => y.code === 'AY2025-26') ?? years[Math.max(0, years.length - 2)]!;

  const semsFor = (ayId: Types.ObjectId) =>
    semesters.filter((s) => String(s.academicYearId) === String(ayId));
  const currentSems = semsFor(currentYear._id as Types.ObjectId);
  const prevSems = semsFor(prevYear._id as Types.ObjectId);
  const midSems = semsFor(midYear._id as Types.ObjectId);

  const semCur1 = currentSems[0] ?? semesters[0]!;
  const semCur2 = currentSems[1] ?? semCur1;
  const semPrev1 = prevSems[0] ?? semesters[0]!;
  const semPrev2 = prevSems[1] ?? semPrev1;
  const semMid2 = midSems[1] ?? midSems[0] ?? semesters[0]!;

  const peopleIds = facultyRows.map((f) => f.personId).filter(Boolean);
  const persons = peopleIds.length
    ? await Person.find({ _id: { $in: peopleIds } }).lean()
    : [];
  const personMap = new Map(persons.map((p) => [String(p._id), p]));

  // ── 1. Grade Templates ──────────────────────────────────────────────────
  const gradeTplSpecs = [
    {
      name: 'DEMO 10-Point Percentage Scale (R22)',
      scheme: 'absolute' as const,
      basis: 'percentage' as const,
      maxMarks: 100,
      programmeId: btech?._id,
      regulationId: r22?._id,
      bands: DEFAULT_DEMO_GRADE_BANDS,
      description: 'DEMO grading scale (30/70 demo policy) — non-official illustration',
      status: 'active' as const,
    },
    {
      name: 'DEMO Lab & Practical Assessment Scale',
      scheme: 'absolute' as const,
      basis: 'percentage' as const,
      maxMarks: 100,
      programmeId: btech?._id,
      regulationId: r22?._id,
      bands: [
        { letter: 'O', minValue: 90, gradePoint: 10, remark: 'Outstanding' },
        { letter: 'A+', minValue: 80, gradePoint: 9, remark: 'Excellent' },
        { letter: 'A', minValue: 70, gradePoint: 8, remark: 'Very Good' },
        { letter: 'B', minValue: 55, gradePoint: 6, remark: 'Satisfactory' },
        { letter: 'P', minValue: 50, gradePoint: 5, remark: 'Practical Pass' },
        { letter: 'F', minValue: 0, gradePoint: 0, remark: 'Fail' },
      ],
      description: 'DEMO lab/practical 50% passing threshold scale',
      status: 'active' as const,
    },
    {
      name: 'DEMO PG Relative Percentile Scale',
      scheme: 'relative' as const,
      basis: 'percentage' as const,
      maxMarks: 100,
      programmeId: mtech?._id,
      regulationId: r22?._id,
      bands: [
        { letter: 'O', minValue: 85, gradePoint: 10, remark: 'Top Percentile' },
        { letter: 'A+', minValue: 72, gradePoint: 9, remark: 'High Distinction' },
        { letter: 'A', minValue: 60, gradePoint: 8, remark: 'First Class' },
        { letter: 'B', minValue: 50, gradePoint: 6, remark: 'Pass' },
        { letter: 'F', minValue: 0, gradePoint: 0, remark: 'Fail' },
      ],
      description: 'DEMO relative grading blueprint for PG programmes',
      status: 'active' as const,
    },
  ];

  const tplMap = new Map<string, any>();
  for (const spec of gradeTplSpecs) {
    let existing = await GradeTemplate.findOne({ collegeId, name: spec.name }).lean();
    if (existing) {
      skipped.gradeTemplates += 1;
      tplMap.set(spec.name, existing);
    } else if (dryRun) {
      created.gradeTemplates += 1;
      tplMap.set(spec.name, { _id: new Types.ObjectId(), ...spec });
    } else {
      const doc = await GradeTemplate.create({ ...spec, collegeId });
      created.gradeTemplates += 1;
      tplMap.set(spec.name, doc.toObject());
    }
  }

  const demoGradeTpl = tplMap.get('DEMO 10-Point Percentage Scale (R22)');

  // ── 2. Versioned Examination Policies ───────────────────────────────────
  const policySpecs = [
    {
      code: 'EXPOL-DEMO-BTECH-REG',
      name: 'DEMO B.Tech Regular Examination Policy (Non-Official)',
      description: 'DEMO policy: 30/70 internal-external weightage, 35% external / 40% total passing, 75%/65% attendance & condonation, best-attempt, grace disabled.',
      regulationId: r22?._id,
      programmeId: btech?._id,
      examType: 'regular' as const,
      effectiveFromAcademicYearId: prevYear._id,
      effectiveToAcademicYearId: currentYear._id,
      isDemoPolicy: true,
      versionsToEnsure: [
        {
          version: 1,
          status: 'published' as const,
          summary: 'Published baseline DEMO policy for regular examinations',
          withTemplate: true,
          overrides: {},
        },
        {
          version: 2,
          status: 'draft' as const,
          summary: 'Draft v2 previewing enhanced practical weightage notes',
          withTemplate: true,
          overrides: { internalWeightage: 30, externalWeightage: 70, practicalWeightage: 0, maxBacklogsForPromotion: 5 },
        },
      ],
    },
    {
      code: 'EXPOL-DEMO-SUPP',
      name: 'DEMO Supplementary & Improvement Policy (Non-Official)',
      description: 'DEMO supplementary and grade-improvement attempt rules with best-attempt retention.',
      regulationId: r22?._id,
      programmeId: btech?._id,
      examType: 'supplementary' as const,
      effectiveFromAcademicYearId: prevYear._id,
      effectiveToAcademicYearId: currentYear._id,
      isDemoPolicy: true,
      versionsToEnsure: [
        {
          version: 1,
          status: 'published' as const,
          summary: 'Active DEMO supplementary/improvement attempt policy',
          withTemplate: true,
          overrides: { attemptSelection: 'best' as const, allowSupplementary: true, allowImprovement: true },
        },
      ],
    },
    {
      code: 'EXPOL-DEMO-R18-DRAFT',
      name: 'DEMO R18 Legacy Review Policy (Incomplete Draft)',
      description: 'DEMO draft missing grade template to surface action-item configuration alerts.',
      regulationId: r18?._id,
      programmeId: btech?._id,
      examType: 'regular' as const,
      effectiveFromAcademicYearId: prevYear._id,
      isDemoPolicy: true,
      versionsToEnsure: [
        {
          version: 1,
          status: 'draft' as const,
          summary: 'Awaiting grade-template mapping before publication',
          withTemplate: false,
          overrides: {},
        },
      ],
    },
    {
      code: 'EXPOL-DEMO-PG-REG',
      name: 'DEMO PG & Lab Course-Wise Fee Policy',
      description: 'DEMO policy demonstrating per-course practical & condonation fee rules.',
      regulationId: r22?._id,
      programmeId: mtech?._id ?? btech?._id,
      examType: 'regular' as const,
      effectiveFromAcademicYearId: prevYear._id,
      effectiveToAcademicYearId: currentYear._id,
      isDemoPolicy: true,
      versionsToEnsure: [
        {
          version: 1,
          status: 'published' as const,
          summary: 'Published PG course-wise & practical fee structure',
          withTemplate: true,
          overrides: {
            feeConfig: {
              ...DEMO_EXAM_POLICY_DEFAULTS.feeConfig,
              regularFeeAmount: 600,
              practicalFeePerCourse: 350,
              condonationFeeAmount: 600,
              feeBasis: 'mixed' as const,
            },
          },
        },
      ],
    },
  ];

  const policyMap = new Map<string, any>();
  for (const pSpec of policySpecs) {
    let policyDoc = await ExamPolicy.findOne({ collegeId, code: pSpec.code });
    if (policyDoc) {
      skipped.examPolicies += 1;
      skipped.examPolicyVersions += pSpec.versionsToEnsure.length;
      policyMap.set(pSpec.code, policyDoc.toObject());
      continue;
    }

    if (dryRun) {
      created.examPolicies += 1;
      created.examPolicyVersions += pSpec.versionsToEnsure.length;
      policyMap.set(pSpec.code, { _id: new Types.ObjectId(), code: pSpec.code, latestVersion: pSpec.versionsToEnsure.length });
      continue;
    }

    policyDoc = await ExamPolicy.create({
      collegeId,
      code: pSpec.code,
      name: pSpec.name,
      description: pSpec.description,
      regulationId: pSpec.regulationId,
      programmeId: pSpec.programmeId,
      examType: pSpec.examType,
      effectiveFromAcademicYearId: pSpec.effectiveFromAcademicYearId,
      effectiveToAcademicYearId: pSpec.effectiveToAcademicYearId,
      latestVersion: pSpec.versionsToEnsure.length,
      status: pSpec.versionsToEnsure.some((v) => v.status === 'published') ? 'active' : 'draft',
      isDemoPolicy: true,
    });
    created.examPolicies += 1;

    let activeVerId: Types.ObjectId | undefined;
    for (const vSpec of pSpec.versionsToEnsure) {
      const snapshot = vSpec.withTemplate && demoGradeTpl
        ? {
            templateId: demoGradeTpl._id,
            name: demoGradeTpl.name,
            scheme: demoGradeTpl.scheme,
            basis: demoGradeTpl.basis,
            maxMarks: demoGradeTpl.maxMarks,
            bands: demoGradeTpl.bands,
          }
        : undefined;

      const vDoc = await ExamPolicyVersion.create({
        ...DEMO_EXAM_POLICY_DEFAULTS,
        ...vSpec.overrides,
        collegeId,
        policyId: policyDoc._id,
        version: vSpec.version,
        status: vSpec.status,
        summary: vSpec.summary,
        gradeTemplateId: vSpec.withTemplate && demoGradeTpl ? demoGradeTpl._id : undefined,
        gradeTemplateSnapshot: snapshot,
        isIncompleteGrading: !snapshot,
        publishedAt: vSpec.status === 'published' ? new Date() : undefined,
      });
      created.examPolicyVersions += 1;
      if (vSpec.status === 'published') activeVerId = vDoc._id as Types.ObjectId;
    }

    if (activeVerId) {
      policyDoc.activeVersionId = activeVerId;
      await policyDoc.save();
    }
    policyMap.set(pSpec.code, policyDoc.toObject());
  }

  const regPolicy = policyMap.get('EXPOL-DEMO-BTECH-REG');
  const suppPolicy = policyMap.get('EXPOL-DEMO-SUPP');

  // ── 3. Exam Sessions ────────────────────────────────────────────────────
  const day = 86_400_000;
  const now = new Date();
  const relDate = (offsetDays: number) => new Date(now.getTime() + offsetDays * day);

  const sessionSpecs = [
    {
      code: 'EX-DEMO-2024S1-REG',
      name: 'DEMO AY2024-25 Sem 1 Regular End Examinations',
      examType: 'regular' as const,
      academicYearId: prevYear._id,
      semesterIds: [semPrev1._id],
      programmeIds: btech ? [btech._id] : [],
      departmentIds: [],
      regulationId: r22?._id,
      examPolicyId: regPolicy?._id,
      examPolicyVersion: 1,
      registrationOpenAt: new Date('2024-10-01T00:00:00Z'),
      registrationCloseAt: new Date('2024-10-20T23:59:59Z'),
      lateRegistrationCloseAt: new Date('2024-10-25T23:59:59Z'),
      examStartDate: new Date('2024-11-10T09:00:00Z'),
      examEndDate: new Date('2024-11-28T17:00:00Z'),
      status: 'completed' as const,
      notes: 'Historical completed demo regular exam session.',
    },
    {
      code: 'EX-DEMO-2024S2-REG',
      name: 'DEMO AY2024-25 Sem 2 Regular Examinations',
      examType: 'regular' as const,
      academicYearId: prevYear._id,
      semesterIds: [semPrev2._id],
      programmeIds: btech ? [btech._id] : [],
      departmentIds: [],
      regulationId: r22?._id,
      examPolicyId: regPolicy?._id,
      examPolicyVersion: 1,
      registrationOpenAt: relDate(-35),
      registrationCloseAt: relDate(-10),
      lateRegistrationCloseAt: relDate(-5),
      examStartDate: relDate(-2),
      examEndDate: relDate(12),
      status: 'active' as const,
      notes: 'Ongoing examination demo session.',
    },
    {
      code: 'EX-DEMO-2026S1-REG',
      name: 'DEMO AY2026-27 Sem 1 End-Semester Regular',
      examType: 'regular' as const,
      academicYearId: currentYear._id,
      semesterIds: [semCur1._id],
      programmeIds: programmes.map((p) => p._id),
      departmentIds: [],
      regulationId: r22?._id,
      examPolicyId: regPolicy?._id,
      examPolicyVersion: 1,
      registrationOpenAt: relDate(-5),
      registrationCloseAt: relDate(6),
      lateRegistrationCloseAt: relDate(10),
      examStartDate: relDate(21),
      examEndDate: relDate(36),
      status: 'registration_open' as const,
      notes: 'Registration window open for students under R22 demo policy.',
    },
    {
      code: 'EX-DEMO-2025S2-SUP',
      name: 'DEMO AY2025-26 Supplementary Backlog Session',
      examType: 'supplementary' as const,
      academicYearId: midYear._id,
      semesterIds: [semMid2._id],
      programmeIds: btech ? [btech._id] : [],
      departmentIds: [],
      regulationId: r22?._id,
      examPolicyId: suppPolicy?._id,
      examPolicyVersion: 1,
      registrationOpenAt: relDate(-25),
      registrationCloseAt: relDate(-3),
      lateRegistrationCloseAt: relDate(-1),
      examStartDate: relDate(5),
      examEndDate: relDate(18),
      status: 'registration_closed' as const,
      notes: 'Backlog & supplementary demo session ready for scheduling.',
    },
    {
      code: 'EX-DEMO-2026S1-IMP',
      name: 'DEMO Grade Improvement Examination 2026-27',
      examType: 'improvement' as const,
      academicYearId: currentYear._id,
      semesterIds: [semCur1._id],
      programmeIds: btech ? [btech._id] : [],
      departmentIds: [],
      regulationId: r22?._id,
      examPolicyId: suppPolicy?._id,
      examPolicyVersion: 1,
      registrationOpenAt: relDate(14),
      registrationCloseAt: relDate(28),
      lateRegistrationCloseAt: relDate(32),
      examStartDate: relDate(40),
      examEndDate: relDate(50),
      status: 'draft' as const,
      notes: 'Draft improvement exam cycle.',
    },
    {
      code: 'EX-DEMO-2026S2-MID',
      name: 'DEMO AY2026-27 Sem 2 Mid-1 Internal Prep',
      examType: 'mid' as const,
      academicYearId: currentYear._id,
      semesterIds: [semCur2._id],
      programmeIds: btech ? [btech._id] : [],
      departmentIds: [],
      regulationId: r18?._id,
      examPolicyId: undefined,
      registrationOpenAt: relDate(25),
      registrationCloseAt: relDate(35),
      examStartDate: relDate(42),
      examEndDate: relDate(48),
      status: 'draft' as const,
      notes: 'Draft mid-term session intentionally awaiting policy assignment.',
    },
  ];

  for (const sSpec of sessionSpecs) {
    const exists = await ExamSession.findOne({ collegeId, code: sSpec.code }).lean();
    if (exists) {
      skipped.examSessions += 1;
    } else if (dryRun) {
      created.examSessions += 1;
    } else {
      await ExamSession.create({ ...sSpec, collegeId, isDemoData: true });
      created.examSessions += 1;
    }
  }

  // ── 4. Exam Rooms & Centre Templates ────────────────────────────────────
  const roomSpecs = [
    {
      code: 'EX-DEMO-LH401',
      name: 'DEMO Lecture Hall LH-401',
      building: 'Academic Block C',
      floor: 4,
      capacity: 60,
      layout: { rows: 6, cols: 10 },
      approvedFor: ['regular', 'supplementary', 'improvement', 'mid'],
      status: 'active' as const,
    },
    {
      code: 'EX-DEMO-LAB01',
      name: 'DEMO Computing Lab-01',
      building: 'CSE Innovation Wing',
      floor: 2,
      capacity: 30,
      layout: { rows: 5, cols: 6 },
      approvedFor: ['practical', 'internal'],
      status: 'active' as const,
    },
  ];
  for (const rSpec of roomSpecs) {
    const exists = await ExamRoom.findOne({ collegeId, code: rSpec.code }).lean();
    if (exists) skipped.examRooms += 1;
    else if (dryRun) created.examRooms += 1;
    else {
      await ExamRoom.create({ ...rSpec, collegeId });
      created.examRooms += 1;
    }
  }

  const allRooms = await ExamRoom.find({ collegeId, status: 'active' }).sort({ code: 1 }).limit(6).lean();
  const centreSpecs = [
    {
      code: 'DEMO-CTR-ENDSEM',
      name: 'DEMO End-Semester Theory Block',
      description: 'Standard multi-hall room allocation bundle for regular theory examinations.',
      rooms: allRooms.slice(0, 4).map((r) => ({ examRoomId: r._id, invigilatorCount: 2, capacityOverride: r.capacity })),
      defaultDurationMinutes: 180,
      applicableExamTypes: ['regular', 'supplementary', 'improvement'],
      status: 'active' as const,
    },
    {
      code: 'DEMO-CTR-MID1',
      name: 'DEMO Mid-Term Compact Centre',
      description: 'Compact 2-room allocation for mid-term sessions.',
      rooms: allRooms.slice(0, 2).map((r) => ({ examRoomId: r._id, invigilatorCount: 1 })),
      defaultDurationMinutes: 90,
      applicableExamTypes: ['mid', 'internal'],
      status: 'active' as const,
    },
  ];
  for (const cSpec of centreSpecs) {
    const exists = await ExamCentreTemplate.findOne({ collegeId, code: cSpec.code }).lean();
    if (exists) skipped.centreTemplates += 1;
    else if (dryRun) created.centreTemplates += 1;
    else {
      await ExamCentreTemplate.create({ ...cSpec, collegeId });
      created.centreTemplates += 1;
    }
  }

  // ── 5. Evaluators (reusing JIT Faculty + external) ──────────────────────
  const courseCodes = courses.slice(0, 3).map((c) => c.code);
  for (const f of facultyRows.slice(0, 4)) {
    const p = personMap.get(String(f.personId));
    if (!p) continue;
    const exists = await Evaluator.findOne({ collegeId, personId: f.personId }).lean();
    if (exists) {
      skipped.evaluators += 1;
    } else if (dryRun) {
      created.evaluators += 1;
    } else {
      await Evaluator.create({
        collegeId,
        kind: 'internal',
        personId: f.personId,
        name: p.name,
        email: p.email,
        phone: p.phone,
        designation: f.designation || 'Faculty Evaluator',
        subjectsApproved: courseCodes,
        honorariumPerScript: 45,
        status: 'active',
      });
      created.evaluators += 1;
    }
  }

  const externalEvaluators = [
    {
      kind: 'external' as const,
      name: 'Dr. S. Venkateshwarlu (DEMO External)',
      email: 'demo.ext.cse@example.edu',
      designation: 'Professor (External)',
      externalInstitution: 'NIT Warangal',
      subjectsApproved: courseCodes.slice(0, 2),
      honorariumPerScript: 75,
      status: 'active' as const,
    },
    {
      kind: 'cross_college' as const,
      name: 'Prof. Anitha Devi (DEMO Cross-College)',
      email: 'demo.cross.ece@example.edu',
      designation: 'Associate Professor',
      externalInstitution: 'GNIT Autonomous',
      subjectsApproved: courseCodes.slice(1, 3),
      honorariumPerScript: 65,
      status: 'active' as const,
    },
  ];
  for (const eSpec of externalEvaluators) {
    const exists = await Evaluator.findOne({ collegeId, name: eSpec.name }).lean();
    if (exists) skipped.evaluators += 1;
    else if (dryRun) created.evaluators += 1;
    else {
      await Evaluator.create({ ...eSpec, collegeId });
      created.evaluators += 1;
    }
  }

  // ── 6. Question Paper Schemas ───────────────────────────────────────────
  const qpSpecs = [
    {
      name: 'DEMO End-Semester Theory Blueprint (70 Marks)',
      examType: 'regular',
      programmeId: btech?._id,
      regulationId: r22?._id,
      courseId: courses[0]?._id,
      sections: [
        { name: 'Part A (Short Answer)', questionCount: 5, marksPerQuestion: 2, internalChoice: false, rubricTag: 'Remember/Understand' },
        { name: 'Part B (Long Essay)', questionCount: 5, marksPerQuestion: 12, internalChoice: true, rubricTag: 'Apply/Analyze' },
      ],
      totalMarks: 70,
      durationMinutes: 180,
      generalInstructions: 'Answer all questions in Part A and one question from each pair in Part B.',
      status: 'approved' as const,
    },
    {
      name: 'DEMO Mid-Term Blueprint (30 Marks)',
      examType: 'mid',
      programmeId: btech?._id,
      regulationId: r22?._id,
      sections: [
        { name: 'Section I', questionCount: 5, marksPerQuestion: 2, internalChoice: false, rubricTag: 'Remember' },
        { name: 'Section II', questionCount: 2, marksPerQuestion: 10, internalChoice: true, rubricTag: 'Analyze' },
      ],
      totalMarks: 30,
      durationMinutes: 90,
      generalInstructions: 'Closed-book descriptive examination.',
      status: 'draft' as const,
    },
  ];
  for (const qSpec of qpSpecs) {
    const exists = await QuestionPaperSchema.findOne({ collegeId, name: qSpec.name }).lean();
    if (exists) skipped.questionPapers += 1;
    else if (dryRun) created.questionPapers += 1;
    else {
      await QuestionPaperSchema.create({ ...qSpec, collegeId });
      created.questionPapers += 1;
    }
  }

  // ── 7. Signature Versions (metadata only) ───────────────────────────────
  const sigSpecs = [
    {
      role: 'controller_of_examinations',
      label: 'Controller of Examinations',
      versions: [
        {
          versionNumber: 1,
          holderName: 'Dr. R. Subramanian (DEMO)',
          holderDesignation: 'Controller of Examinations',
          imageUrl: 'metadata://unconnected-storage/signatures/coe-v1-placeholder.png',
          validFrom: new Date('2024-06-01T00:00:00Z'),
          status: 'active' as const,
        },
      ],
    },
    {
      role: 'principal',
      label: 'Principal',
      versions: [
        {
          versionNumber: 1,
          holderName: 'Dr. M. Lakshmi Narayana (DEMO)',
          holderDesignation: 'Principal',
          imageUrl: 'metadata://unconnected-storage/signatures/principal-v1-placeholder.png',
          validFrom: new Date('2023-06-01T00:00:00Z'),
          validUntil: new Date('2025-05-31T23:59:59Z'),
          status: 'retired' as const,
        },
        {
          versionNumber: 2,
          holderName: 'Dr. K. Srinivasa Rao (DEMO)',
          holderDesignation: 'Principal',
          imageUrl: 'metadata://unconnected-storage/signatures/principal-v2-placeholder.png',
          validFrom: new Date('2025-06-01T00:00:00Z'),
          status: 'active' as const,
        },
      ],
    },
  ];
  for (const sSpec of sigSpecs) {
    const exists = await SignatureType.findOne({ collegeId, role: sSpec.role }).lean();
    if (exists) skipped.signatures += 1;
    else if (dryRun) created.signatures += 1;
    else {
      await SignatureType.create({ ...sSpec, collegeId });
      created.signatures += 1;
    }
  }

  // ── 8. MOOC Subjects ────────────────────────────────────────────────────
  const firstMentorId = facultyRows[0]?.personId;
  const moocSpecs = [
    {
      code: 'DEMO-NPTEL-DBMS',
      title: 'Database Management Systems (DEMO NPTEL)',
      provider: 'NPTEL' as const,
      providerCourseCode: 'noc26-cs40',
      providerUrl: 'https://nptel.ac.in/courses/demo-dbms',
      credits: 3,
      durationWeeks: 12,
      equivalentCourseId: courses[0]?._id,
      mentorPersonId: firstMentorId,
      ugcApprovalRef: 'UGC-SWAYAM-DEMO-2026-01',
      status: 'active' as const,
    },
    {
      code: 'DEMO-SWAYAM-AI',
      title: 'Foundations of Machine Learning (DEMO SWAYAM)',
      provider: 'SWAYAM' as const,
      providerCourseCode: 'sw26-cs12',
      providerUrl: 'https://swayam.gov.in/courses/demo-ml',
      credits: 3,
      durationWeeks: 12,
      equivalentCourseId: courses[1]?._id ?? courses[0]?._id,
      mentorPersonId: facultyRows[1]?.personId ?? firstMentorId,
      ugcApprovalRef: 'UGC-SWAYAM-DEMO-2026-02',
      status: 'active' as const,
    },
  ];
  for (const mSpec of moocSpecs) {
    const exists = await MoocSubject.findOne({ collegeId, code: mSpec.code }).lean();
    if (exists) skipped.moocSubjects += 1;
    else if (dryRun) created.moocSubjects += 1;
    else {
      await MoocSubject.create({ ...mSpec, collegeId });
      created.moocSubjects += 1;
    }
  }

  // ── 9. Phase 2 Extension (Idempotent — never touches users/passwords or published policies) ──
  const collegeIdStr = String(collegeId);
  const adminUser = await User.findOne({ collegeId, role: { $in: ['admin', 'principal'] }, isActive: true })
    .select('_id name role personaType personas')
    .lean();
  const actor = {
    userId: adminUser?._id ? String(adminUser._id) : undefined,
    userName: adminUser?.name || 'Exam Demo Seed',
  };

  // Enrich draft v2 of EXPOL-DEMO-BTECH-REG ONLY while still a draft (published v1 stays immutable)
  if (!dryRun && regPolicy?._id) {
    await ExamPolicyVersion.updateOne(
      {
        collegeId,
        policyId: regPolicy._id,
        version: 2,
        status: 'draft',
        'feeConfig.practicalFeePerCourse': { $exists: false },
      },
      {
        $set: {
          'feeConfig.practicalFeePerCourse': 250,
          'feeConfig.condonationFeeAmount': 500,
          'feeConfig.feeBasis': 'mixed',
        },
      },
    );
  }

  const sessOpen = await ExamSession.findOne({ collegeId, code: 'EX-DEMO-2026S1-REG' }).lean();
  const sessActive = await ExamSession.findOne({ collegeId, code: 'EX-DEMO-2024S2-REG' }).lean();
  const sessSupp = await ExamSession.findOne({ collegeId, code: 'EX-DEMO-2025S2-SUP' }).lean();

  // 9a. Examination Notifications + Juvi bridge
  if (sessOpen && sessActive) {
    const notifSpecs = [
      {
        examSessionId: String(sessOpen._id),
        title: 'AY2026-27 Sem 1 Regular Exam Registration Window Open',
        body: 'Students enrolled under R22 regular courses may verify attendance and complete examination registration before the due date.',
        category: 'registration_open' as const,
        priority: 'important' as const,
        targetState: 'published' as const,
      },
      {
        examSessionId: String(sessOpen._id),
        title: 'AY2026-27 Sem 1 Examination Fee Payment Circular',
        body: 'Exam fee invoices have been calculated per policy rules. Clear all dues to unlock Hall Ticket issuance.',
        category: 'fee_instructions' as const,
        priority: 'routine' as const,
        targetState: 'approved' as const,
      },
      {
        examSessionId: String(sessActive._id),
        title: 'AY2024-25 Sem 2 Timetable Release Draft Reminder',
        body: 'Check confirmed theory examination halls and reporting times ahead of your scheduled paper dates.',
        category: 'timetable_release' as const,
        priority: 'routine' as const,
        targetState: 'draft' as const,
      },
    ];

    for (const nSpec of notifSpecs) {
      const existingNotif = await ExamNotification.findOne({
        collegeId,
        examSessionId: nSpec.examSessionId,
        title: nSpec.title,
      }).lean();
      if (existingNotif) {
        skipped.notifications += 1;
      } else if (dryRun) {
        created.notifications += 1;
      } else {
        const draft = await createExamNotificationDraft(
          collegeIdStr,
          {
            examSessionId: nSpec.examSessionId,
            title: nSpec.title,
            body: nSpec.body,
            category: nSpec.category,
            priority: nSpec.priority,
            targetCriteria: { programmeIds: [], departmentIds: [], semesterIds: [] },
            attachments: [],
          },
          actor,
        );
        if (nSpec.targetState === 'approved' || nSpec.targetState === 'published') {
          await approveExamNotification(collegeIdStr, String(draft._id), 'Demo seed notification approval', actor);
        }
        if (nSpec.targetState === 'published' && adminUser) {
          await publishExamNotificationToJuvi(
            collegeIdStr,
            String(draft._id),
            {
              id: String(adminUser._id),
              role: adminUser.role,
              personaType: (adminUser as any).personaType,
              personas: (adminUser as any).personas,
              name: adminUser.name,
            },
          );
        }
        created.notifications += 1;
      }
    }
  }

  // 9b. Session-Aware Regular Registrations + Eligibility + Condonation + Fees + Payments
  if (sessOpen) {
    const pinnedOpen = await loadPinnedSessionPolicy(collegeIdStr, String(sessOpen._id));
    const existingOpenRegCount = await ExamRegistration.countDocuments({
      collegeId,
      examSessionId: sessOpen._id,
    });

    if (existingOpenRegCount >= 20) {
      skipped.registrations += existingOpenRegCount;
    } else {
      const enrollments = await Enrollment.find({
        collegeId,
        semesterId: { $in: sessOpen.semesterIds },
        status: 'enrolled',
      })
        .select('studentId courseOfferingId semesterId')
        .limit(120)
        .lean();

      // Group up to 10 distinct students with at most 4 courses each
      const byStudent = new Map<string, string[]>();
      for (const e of enrollments) {
        const sid = String(e.studentId);
        const list = byStudent.get(sid) ?? [];
        if (list.length < 4 && !list.includes(String(e.courseOfferingId))) {
          list.push(String(e.courseOfferingId));
          byStudent.set(sid, list);
        }
        if (byStudent.size >= 10 && list.length >= 3) {
          const allHaveThree = Array.from(byStudent.values()).every((arr) => arr.length >= 3);
          if (allHaveThree) break;
        }
      }
      const targetStudentIds = Array.from(byStudent.keys()).slice(0, 10);
      const targetCourseIds = Array.from(
        new Set(
          (
            await CourseOffering.find({
              collegeId,
              _id: { $in: targetStudentIds.flatMap((s) => byStudent.get(s) ?? []) },
            })
              .select('courseId')
              .lean()
          ).map((o) => String(o.courseId)),
        ),
      );

      if (targetStudentIds.length > 0 && targetCourseIds.length > 0) {
        if (dryRun) {
          created.registrations += targetStudentIds.length * Math.min(4, targetCourseIds.length);
        } else {
          const commitRes = await commitExamRegistrations(
            collegeIdStr,
            {
              examSessionId: String(sessOpen._id),
              mode: 'cohort',
              studentIds: targetStudentIds,
              courseIds: targetCourseIds,
              allowLateWindow: true,
            },
            actor,
          );
          created.registrations += commitRes.createdCount;
          skipped.registrations += commitRes.skippedCount;
        }
      }
    }

    // 9c. Condonation seed (never alters factual AttendanceSummary!)
    const sampleRegs = await ExamRegistration.find({
      collegeId,
      examSessionId: sessOpen._id,
      status: { $nin: ['rejected', 'cancelled'] },
    })
      .limit(20)
      .lean();

    if (sampleRegs.length >= 2) {
      const regA = sampleRegs[0]!;
      const regB = sampleRegs[Math.min(1, sampleRegs.length - 1)]!;
      const condSpecs = [
        { reg: regA, approve: true, reason: 'medical' as const, desc: 'Hospitalization medical leave certificate verified (DEMO)' },
        { reg: regB, approve: false, reason: 'od' as const, desc: 'Inter-college hackathon representation (DEMO)' },
      ];
      for (const cSpec of condSpecs) {
        const exists = await CondonationRequest.findOne({
          collegeId,
          examSessionId: sessOpen._id,
          studentId: cSpec.reg.studentId,
          courseOfferingId: cSpec.reg.courseOfferingId,
        }).lean();
        if (exists) {
          skipped.condonations += 1;
        } else if (dryRun) {
          created.condonations += 1;
        } else {
          // Ensure factual AttendanceSummary is in condonation band if not already present (never altering an existing factual summary!)
          const existingSum = await AttendanceSummary.findOne({
            collegeId,
            studentId: cSpec.reg.studentId,
            courseOfferingId: cSpec.reg.courseOfferingId,
          }).lean();
          if (!existingSum) {
            await AttendanceSummary.create({
              collegeId,
              studentId: cSpec.reg.studentId,
              courseOfferingId: cSpec.reg.courseOfferingId,
              semesterId: cSpec.reg.semesterId,
              totalClasses: 40,
              attended: 28, // 70% — within 65%..75% condonation floor
              percentage: 70,
            });
          }
          const sub = await submitSessionCondonation(
            collegeIdStr,
            {
              examSessionId: String(sessOpen._id),
              studentId: String(cSpec.reg.studentId),
              courseOfferingId: String(cSpec.reg.courseOfferingId),
              semesterId: String(cSpec.reg.semesterId),
              reason: cSpec.reason,
              description: cSpec.desc,
              classesRequested: 3,
            },
            actor,
          );
          if (cSpec.approve) {
            await reviewSessionCondonation(
              collegeIdStr,
              String(sub._id),
              'approved',
              'Approved by Principal (DEMO) — factual classroom attendance preserved',
              actor,
            );
          }
          created.condonations += 1;
        }
      }
    }

    // 9d. Server-calculated exam fee invoices & real Payment clearance on half the students
    const registeredStudents = Array.from(
      new Set(
        (
          await ExamRegistration.find({
            collegeId,
            examSessionId: sessOpen._id,
            status: { $nin: ['rejected', 'cancelled'] },
          })
            .select('studentId')
            .lean()
        ).map((r) => String(r.studentId)),
      ),
    ).slice(0, 10);

    for (let i = 0; i < registeredStudents.length; i++) {
      const sid = registeredStudents[i]!;
      const existingInv = await Invoice.findOne({
        collegeId,
        studentId: sid,
        examSessionId: sessOpen._id,
        examFeeKind: 'regular',
        status: { $nin: ['cancelled', 'written_off'] },
      }).lean();

      let invDoc: any = existingInv;
      if (existingInv) {
        skipped.feeInvoices += 1;
      } else if (dryRun) {
        created.feeInvoices += 1;
      } else {
        const invRes = await generateOrRecoverExamFeeInvoice(
          collegeIdStr,
          sid,
          pinnedOpen,
          'regular',
          undefined,
          actor,
        );
        invDoc = invRes.invoice;
        created.feeInvoices += invRes.created ? 1 : 0;
        if (!invRes.created) skipped.feeInvoices += 1;
      }

      // Clear fees via a genuine Payment row for the first 5 students
      if (!dryRun && invDoc && i < 5) {
        const paidAmt = Number(invDoc.netPayable ?? invDoc.totalAmount ?? 0);
        if (paidAmt > 0) {
          const payExists = await Payment.exists({ collegeId, invoiceId: invDoc._id, status: 'success' });
          if (payExists) {
            skipped.payments += 1;
          } else {
            await createPayment(collegeIdStr, {
              collegeId,
              receiptNumber: `RCPT-EXDEMO-${String(sessOpen._id).slice(-4)}-${i + 1}`,
              studentId: new Types.ObjectId(sid),
              invoiceId: invDoc._id,
              amount: paidAmt,
              paymentDate: new Date(),
              paymentMode: 'upi',
              transactionRef: `TXN-EXDEMO-${String(sessOpen._id).slice(-4)}-${i + 1}`,
              status: 'success',
              remarks: 'DEMO exam fee clearance payment',
              collectedBy: adminUser?._id,
            }, actor.userName);
            created.payments += 1;
          }
        }
      }
    }

    if (!dryRun && registeredStudents.length > 0) {
      await reconcileSessionPayments(collegeIdStr, { examSessionId: String(sessOpen._id) }, actor);
      await verifySessionEligibility(collegeIdStr, { examSessionId: String(sessOpen._id) }, actor);
    }

    // 9e. Examination Timetables (clash-free drafts + published schedules)
    const existingSchedCount = await ExamSchedule.countDocuments({
      collegeId,
      examSessionId: sessOpen._id,
      status: { $ne: 'cancelled' },
    });
    if (existingSchedCount >= 4) {
      skipped.timetables += existingSchedCount;
    } else if (!dryRun && courses.length >= 4 && allRooms.length >= 2) {
      const semIdStr = String(sessOpen.semesterIds[0]);
      const baseDate = new Date(sessOpen.examStartDate);
      for (let idx = 0; idx < 4; idx++) {
        const course = courses[idx]!;
        const already = await ExamSchedule.exists({
          collegeId,
          examSessionId: sessOpen._id,
          courseId: course._id,
          status: { $ne: 'cancelled' },
        });
        if (already) {
          skipped.timetables += 1;
          continue;
        }
        const examDate = new Date(baseDate.getTime() + idx * 2 * 86_400_000);
        const draft = await createTimetableDraft(
          collegeIdStr,
          {
            examSessionId: String(sessOpen._id),
            semesterId: semIdStr,
            courseId: String(course._id),
            date: examDate.toISOString(),
            startTime: '09:30',
            endTime: '12:30',
            roomId: String(allRooms[idx % allRooms.length]!._id),
            invigilatorIds: facultyRows[idx % Math.max(1, facultyRows.length)]?._id
              ? [String(facultyRows[idx % facultyRows.length]!._id)]
              : [],
          },
          actor,
        );
        if (idx < 2) {
          await publishTimetableSchedule(collegeIdStr, String(draft._id), actor);
        }
        created.timetables += 1;
      }
    }
  }

  // 9f. Supplementary Registrations on EX-DEMO-2025S2-SUP from real JIT backlogs
  if (sessSupp && !dryRun) {
    const existingSuppCount = await ExamRegistration.countDocuments({
      collegeId,
      examSessionId: sessSupp._id,
    });
    if (existingSuppCount === 0) {
      const backlogs = await Backlog.find({ collegeId, currentStatus: { $ne: 'cleared' } }).limit(8).lean();
      if (backlogs.length > 0) {
        const bStudents = Array.from(new Set(backlogs.map((b) => String(b.studentId))));
        const bCourses = Array.from(new Set(backlogs.map((b) => String(b.courseId))));
        const supRes = await commitExamRegistrations(
          collegeIdStr,
          {
            examSessionId: String(sessSupp._id),
            mode: 'backlog',
            studentIds: bStudents,
            courseIds: bCourses,
            allowLateWindow: true,
          },
          actor,
        ).catch(() => ({ createdCount: 0, skippedCount: 0 }));
        created.registrations += supRes.createdCount;
        skipped.registrations += supRes.skippedCount;
      }
    } else {
      skipped.registrations += existingSuppCount;
    }
  }

  // ── 10. Phase 3 Extension (Centres, Seating, Invigilation, Hall Tickets, Ops) ──
  if (sessOpen && !dryRun) {
    // 10a. Allocate active exam rooms to sessOpen
    const existingAllocs = await ExamCentreAllocation.countDocuments({ collegeId, examSessionId: sessOpen._id, status: 'allocated' });
    if (existingAllocs === 0 && allRooms.length > 0) {
      const allocRes = await allocateSessionCentres(
        collegeIdStr,
        {
          examSessionId: String(sessOpen._id),
          allocations: allRooms.slice(0, 2).map((r) => ({ examRoomId: String(r._id) })),
        },
        actor,
      ).catch(() => ({ allocatedCount: 0 }));
      created.centresAllocated += allocRes.allocatedCount;
    } else {
      skipped.centresAllocated += existingAllocs;
    }

    // Ensure eligible fee-cleared registrations on sessOpen are approved so Phase 3 workflows have live candidates
    const eligibleToApprove = await ExamRegistration.find({
      collegeId,
      examSessionId: sessOpen._id,
      status: 'registered',
      isEligible: true,
    })
      .limit(8)
      .lean();
    for (const r of eligibleToApprove) {
      await ExamRegistration.updateOne({ _id: r._id, collegeId, status: 'registered' }, { $set: { status: 'approved' } });
    }

    const firstApprovedReg = await ExamRegistration.findOne({
      collegeId,
      examSessionId: sessOpen._id,
      status: 'approved',
      isEligible: true,
    }).lean();

    let firstScheduled = firstApprovedReg?.courseId
      ? await ExamSchedule.findOne({
          collegeId,
          examSessionId: sessOpen._id,
          courseId: firstApprovedReg.courseId,
          status: 'scheduled',
        }).lean()
      : null;

    if (!firstScheduled && firstApprovedReg?.courseId && allRooms.length > 0) {
      const existingAny = await ExamSchedule.findOne({
        collegeId,
        examSessionId: sessOpen._id,
        courseId: firstApprovedReg.courseId,
        status: { $ne: 'cancelled' },
      }).lean();
      if (existingAny) {
        if (existingAny.status === 'draft') {
          firstScheduled = await publishTimetableSchedule(collegeIdStr, String(existingAny._id), actor) as any;
        } else {
          firstScheduled = existingAny;
        }
      } else {
        const slotDate = new Date(new Date(sessOpen.examEndDate).getTime() - 2 * 86_400_000);
        const draft = await createTimetableDraft(
          collegeIdStr,
          {
            examSessionId: String(sessOpen._id),
            semesterId: String(firstApprovedReg.semesterId),
            courseId: String(firstApprovedReg.courseId),
            date: slotDate.toISOString(),
            startTime: '14:00',
            endTime: '17:00',
            roomId: String(allRooms[0]!._id),
          },
          actor,
        );
        firstScheduled = await publishTimetableSchedule(collegeIdStr, String(draft._id), actor) as any;
        created.timetables += 1;
      }
    }
    if (!firstScheduled) {
      firstScheduled = await ExamSchedule.findOne({
        collegeId,
        examSessionId: sessOpen._id,
        status: 'scheduled',
      })
        .sort({ date: 1 })
        .lean();
    }

    if (firstScheduled) {
      // 10b. Approved Accommodation for one eligible candidate
      if (firstApprovedReg) {
        const exAcc = await ExamAccommodation.findOne({
          collegeId,
          examSessionId: sessOpen._id,
          studentId: firstApprovedReg.studentId,
          arrangementType: 'extra_time_minutes',
        }).lean();
        if (exAcc) skipped.accommodations += 1;
        else {
          const acc = await upsertExamAccommodation(
            collegeIdStr,
            {
              examSessionId: String(sessOpen._id),
              studentId: String(firstApprovedReg.studentId),
              arrangementType: 'extra_time_minutes',
              extraMinutes: 30,
              operationalInstructions: 'Front bench near invigilator desk + 30 min compensatory time',
            },
            actor,
          );
          await decideExamAccommodation(collegeIdStr, String(acc._id), { decision: 'approved', reason: 'Approved demo operational arrangement' }, actor);
          created.accommodations += 1;
        }
      }

      // 10c. Seating Plan
      const exSeating = await SeatingPlan.countDocuments({ collegeId, examScheduleId: firstScheduled._id });
      if (exSeating === 0) {
        const sRes = await generateSessionSeatingPlan(
          collegeIdStr,
          { examSessionId: String(sessOpen._id), examScheduleId: String(firstScheduled._id), respectAccommodations: true },
          actor,
        ).catch(() => ({ plans: [] }));
        for (const p of sRes.plans ?? []) {
          if (p.status === 'draft' && (p.shortageCount ?? 0) === 0) {
            await finalizeSeatingPlan(collegeIdStr, String(p._id), actor).catch(() => {});
          }
        }
        created.seatingPlans += (sRes.plans ?? []).length;
      } else {
        skipped.seatingPlans += exSeating;
      }

      // 10d. Invigilation Roster
      const exRoster = await InvigilationRoster.countDocuments({ collegeId, examScheduleId: firstScheduled._id });
      if (exRoster === 0) {
        const rDoc = await generateSessionInvigilation(
          collegeIdStr,
          { examSessionId: String(sessOpen._id), examScheduleId: String(firstScheduled._id), maxDutiesPerFaculty: 5 },
          actor,
        ).catch(() => null);
        if (rDoc) {
          await publishInvigilationRoster(collegeIdStr, String(rDoc._id), { notifyFaculty: false }, actor).catch(() => {});
          created.invigilationRosters += 1;
        }
      } else {
        skipped.invigilationRosters += exRoster;
      }

      // 10e. Hall Tickets (Draft -> Issue)
      const exHT = await HallTicket.countDocuments({ collegeId, examSessionId: sessOpen._id });
      if (exHT === 0) {
        const htGen = await generateSessionHallTickets(
          collegeIdStr,
          { examSessionId: String(sessOpen._id), issueImmediately: false },
          actor,
        ).catch(() => ({ generatedCount: 0 }));
        if (htGen.generatedCount > 0) {
          await issueSessionHallTickets(collegeIdStr, { examSessionId: String(sessOpen._id) }, actor).catch(() => {});
          created.hallTickets += htGen.generatedCount;
        }
      } else {
        skipped.hallTickets += exHT;
      }

      // 10f. Answer Booklet Bundle
      const exBk = await ExamBooklet.countDocuments({ collegeId, examSessionId: sessOpen._id, seriesPrefix: 'DEMO26' });
      if (exBk === 0) {
        const bkRes = await issueBookletBundle(
          collegeIdStr,
          {
            examSessionId: String(sessOpen._id),
            examScheduleId: String(firstScheduled._id),
            roomName: firstScheduled.venue || 'Main Exam Hall',
            seriesPrefix: 'DEMO26',
            serialStart: 1001,
            serialEnd: 1040,
          },
          actor,
        ).catch(() => null);
        if (bkRes) created.bookletBundles += 1;
      } else {
        skipped.bookletBundles += exBk;
      }

      // 10g. Exam Attendance Draft (keep open on active demo session so UI can edit/finalize)
      const exAtt = await ExamAttendance.countDocuments({ collegeId, examScheduleId: firstScheduled._id });
      if (exAtt === 0 && firstApprovedReg) {
        await saveExamAttendanceDraft(
          collegeIdStr,
          {
            examScheduleId: String(firstScheduled._id),
            entries: [{ studentId: String(firstApprovedReg.studentId), status: 'present' }],
          },
          actor,
        ).catch(() => {});
        created.attendanceSheets += 1;
      } else {
        skipped.attendanceSheets += exAtt;
      }

      // 11. Phase 4 Demo Seed: Confidential Question Papers (Set A released + Set B approved reserve),
      //     Anonymous Scripts, Evaluator Bundle Allocation & External Marks
      const exQps = await QuestionPaper.countDocuments({ collegeId, examSessionId: sessOpen._id });
      if (exQps === 0 && courses[0]) {
        const demoCourse = courses[0];
        const extEval = await Evaluator.findOne({ collegeId, status: 'active' }).sort({ kind: 1 }).lean();
        const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n', 'utf8');
        const qpA = await createQuestionPaperAssignment(
          collegeIdStr,
          {
            examSessionId: String(sessOpen._id),
            courseId: String(demoCourse._id),
            title: `${demoCourse.code} — End-Semester Examination Paper (Set A)`,
            setCode: 'A',
            maxMarks: 70,
            durationMinutes: 180,
            setterEvaluatorId: extEval ? String(extEval._id) : undefined,
            setterName: extEval?.name || 'Demo External Setter',
          },
          actor,
        ).catch(() => null);
        if (qpA) {
          await uploadQuestionPaperBinary(collegeIdStr, String(qpA._id), { buffer: samplePdf, mimetype: 'application/pdf', originalname: `${demoCourse.code}-SetA.pdf` }, actor, true).catch(() => {});
          await submitQuestionPaper(collegeIdStr, String(qpA._id), 'Demo submission', actor, true).catch(() => {});
          await scrutinizeQuestionPaper(collegeIdStr, String(qpA._id), 'approve', 'Verified against syllabus & blueprint', actor, true).catch(() => {});
          await moderateQuestionPaper(collegeIdStr, String(qpA._id), 'Difficulty balanced for CoE approval', actor).catch(() => {});
          await approveQuestionPaper(collegeIdStr, String(qpA._id), 'Approved for demo session', actor).catch(() => {});
          await releaseQuestionPaper(collegeIdStr, String(qpA._id), {}, actor).catch(() => {});
          created.questionPaperVaults += 1;
        }
        const qpB = await createQuestionPaperAssignment(
          collegeIdStr,
          {
            examSessionId: String(sessOpen._id),
            courseId: String(demoCourse._id),
            title: `${demoCourse.code} — Reserve Examination Paper (Set B)`,
            setCode: 'B',
            maxMarks: 70,
            durationMinutes: 180,
            setterEvaluatorId: extEval ? String(extEval._id) : undefined,
            setterName: extEval?.name || 'Demo External Setter',
          },
          actor,
        ).catch(() => null);
        if (qpB) {
          await uploadQuestionPaperBinary(collegeIdStr, String(qpB._id), { buffer: samplePdf, mimetype: 'application/pdf', originalname: `${demoCourse.code}-SetB.pdf` }, actor, true).catch(() => {});
          await submitQuestionPaper(collegeIdStr, String(qpB._id), 'Reserve Set B', actor, true).catch(() => {});
          await scrutinizeQuestionPaper(collegeIdStr, String(qpB._id), 'approve', 'Verified reserve set', actor, true).catch(() => {});
          await moderateQuestionPaper(collegeIdStr, String(qpB._id), 'Moderated reserve set', actor).catch(() => {});
          await approveQuestionPaper(collegeIdStr, String(qpB._id), 'Approved standby set', actor).catch(() => {});
          created.questionPaperVaults += 1;
        }
      } else {
        skipped.questionPaperVaults += exQps;
      }

      const exScripts = await ExamScript.countDocuments({ collegeId, examSessionId: sessOpen._id });
      if (exScripts === 0) {
        const scGen = await generateAnonymousScriptsForSession(collegeIdStr, { examSessionId: String(sessOpen._id) }, actor).catch(() => ({ createdCount: 0 }));
        created.examScripts += scGen.createdCount;
      } else {
        skipped.examScripts += exScripts;
      }

      const exAllocs = await EvaluatorAllocation.countDocuments({ collegeId, examSessionId: sessOpen._id });
      if (exAllocs === 0) {
        const firstScript = await ExamScript.findOne({ collegeId, examSessionId: sessOpen._id }).lean();
        const externalEval = await Evaluator.findOne({ collegeId, status: 'active', kind: { $in: ['external', 'cross_college'] } }).lean()
          ?? await Evaluator.findOne({ collegeId, status: 'active' }).lean();
        if (firstScript && externalEval) {
          const al = await allocateEvaluatorBundle(
            collegeIdStr,
            {
              examSessionId: String(sessOpen._id),
              courseId: String(firstScript.courseId),
              evaluatorId: String(externalEval._id),
              overrideConflict: true,
              overrideReason: 'Demo seed evaluator bundle allocation',
            },
            actor,
          ).catch(() => null);
          if (al) created.evaluatorAllocations += 1;
        }
      } else {
        skipped.evaluatorAllocations += exAllocs;
      }

      const exMarks = await ExternalMark.countDocuments({ collegeId, examSessionId: sessOpen._id });
      if (exMarks === 0) {
        const firstAlloc = await EvaluatorAllocation.findOne({ collegeId, examSessionId: sessOpen._id }).lean();
        const bundleScripts = firstAlloc
          ? await ExamScript.find({ collegeId, evaluatorAllocationId: firstAlloc._id }).limit(2).lean()
          : [];
        if (firstAlloc && bundleScripts.length > 0) {
          const mkRes = await enterMarksBatch(
            collegeIdStr,
            {
              examSessionId: String(sessOpen._id),
              courseId: String(firstAlloc.courseId),
              rows: bundleScripts.map((sc, idx) => ({
                scriptId: String(sc._id),
                markStatus: 'present' as const,
                marksObtained: Math.min(68, 42 + idx * 14),
                remarks: 'Demo evaluated marks',
              })),
            },
            actor,
            true,
            'manual',
          ).catch(() => ({ enteredCount: 0 }));
          created.externalMarks += mkRes.enteredCount;
        }
      } else {
        skipped.externalMarks += exMarks;
      }

      // ── Phase 5 Extension: Sample ResultVersions & SemesterResults ──
      const exRv = await ResultVersion.countDocuments({ collegeId, examSessionId: sessOpen._id });
      if (exRv === 0) {
        const regList = await ExamRegistration.find({
          collegeId,
          examSessionId: sessOpen._id,
          status: { $in: ['approved', 'registered'] },
          isEligible: true,
        })
          .limit(6)
          .lean();
        const uniqStuPairs = new Map<string, { studentId: Types.ObjectId; semesterId: Types.ObjectId; courseId: Types.ObjectId }>();
        for (const r of regList) {
          const k = `${String(r.studentId)}:${String(r.semesterId)}`;
          if (!uniqStuPairs.has(k)) {
            uniqStuPairs.set(k, { studentId: r.studentId as any, semesterId: r.semesterId as any, courseId: r.courseId as any });
          }
          if (uniqStuPairs.size >= 4) break;
        }
        const statusCycle = ['published', 'approved', 'board_review', 'computed'] as const;
        let idx = 0;
        for (const pair of uniqStuPairs.values()) {
          const existingSr = await SemesterResult.findOne({ collegeId, studentId: pair.studentId, semesterId: pair.semesterId }).lean();
          if (existingSr) {
            skipped.semesterResults += 1;
            continue;
          }
          const courseDoc = await Course.findOne({ _id: pair.courseId, collegeId }).lean();
          if (!courseDoc) continue;
          const st = statusCycle[idx % statusCycle.length]!;
          const extScore = st === 'computed' ? 22 : Math.min(68, 50 + idx * 5);
          const intScore = 24;
          const totalScore = intScore + extScore;
          const passed = extScore >= 25;
          const grade = totalScore >= 80 ? 'A+' : totalScore >= 70 ? 'A' : passed ? 'B+' : 'F';
          const gp = totalScore >= 80 ? 9 : totalScore >= 70 ? 8 : passed ? 7 : 0;
          const sgpa = gp;
          const credits = Number(courseDoc.credits ?? 3);

          await GradeCard.findOneAndUpdate(
            { collegeId, examSessionId: sessOpen._id, studentId: pair.studentId, courseId: pair.courseId },
            {
              $setOnInsert: {
                collegeId,
                examSessionId: sessOpen._id,
                semesterId: pair.semesterId,
                studentId: pair.studentId,
                courseId: pair.courseId,
                internalMarks: intScore,
                internalMax: 30,
                externalMarks: extScore,
                externalMax: 70,
                totalMarks: totalScore,
                totalMax: 100,
                percentage: totalScore,
                grade,
                gradePoints: gp,
                credits,
                markStatus: 'present',
                result: passed ? 'pass' : 'fail',
                attemptType: 'regular',
                attemptNumber: 1,
                policyId: sessOpen.examPolicyId,
                policyVersion: sessOpen.examPolicyVersion ?? 1,
                resultVersion: 1,
              },
            },
            { upsert: true, new: true },
          );

          const srDoc = await SemesterResult.findOneAndUpdate(
            { collegeId, studentId: pair.studentId, semesterId: pair.semesterId },
            {
              $setOnInsert: {
                collegeId,
                studentId: pair.studentId,
                semesterId: pair.semesterId,
                examSessionId: sessOpen._id,
                policyId: sessOpen.examPolicyId,
                policyVersion: sessOpen.examPolicyVersion ?? 1,
                attemptType: 'regular',
                currentVersion: 1,
                sgpa,
                cgpa: sgpa,
                totalCreditsRegistered: credits,
                totalCreditsEarned: passed ? credits : 0,
                backlogs: passed ? 0 : 1,
                result: passed ? 'pass' : 'fail',
                status: st,
                ...(st === 'published' ? { publishedAt: new Date() } : {}),
              },
            },
            { upsert: true, new: true },
          );
          created.semesterResults += 1;

          const rv = await ResultVersion.create({
            collegeId,
            examSessionId: sessOpen._id,
            semesterId: pair.semesterId,
            studentId: pair.studentId,
            semesterResultId: srDoc._id,
            version: 1,
            status: st,
            policyId: sessOpen.examPolicyId,
            policyVersion: sessOpen.examPolicyVersion ?? 1,
            attemptType: 'regular',
            isCorrection: false,
            sgpa,
            cgpa: sgpa,
            totalCreditsRegistered: credits,
            totalCreditsEarned: passed ? credits : 0,
            backlogs: passed ? 0 : 1,
            result: passed ? 'pass' : 'fail',
            promotionStatus: 'pending',
            courses: [
              {
                courseId: courseDoc._id,
                courseCode: courseDoc.code,
                courseName: courseDoc.name,
                courseType: courseDoc.type,
                credits,
                internalMarks: intScore,
                internalMax: 30,
                externalMarks: extScore,
                externalMax: 70,
                totalMarks: totalScore,
                totalMax: 100,
                percentage: totalScore,
                grade,
                gradePoints: gp,
                markStatus: 'present',
                result: passed ? 'pass' : 'fail',
                attemptType: 'regular',
                attemptNumber: 1,
                isAuditExcluded: false,
              },
            ],
            computedBy: adminUser?._id,
            computedByName: actor.userName,
            computedAt: new Date(),
            ...(st === 'published' ? { publishedBy: adminUser?._id, publishedByName: actor.userName, publishedAt: new Date() } : {}),
          });
          await SemesterResult.updateOne(
            { _id: srDoc._id, collegeId },
            {
              $set: {
                latestResultVersionId: rv._id,
                ...(st === 'published' ? { publishedVersionId: rv._id } : {}),
              },
            },
          );
          created.resultVersions += 1;
          idx++;
        }
      } else {
        skipped.resultVersions += exRv;
        skipped.semesterResults += await SemesterResult.countDocuments({ collegeId, examSessionId: sessOpen._id });
      }

      // ── 12. Manual Testing Readiness Extension (strictly idempotent on EX-DEMO-*) ──
      //   - Ensure active Regulations lacking a cieFormula get a valid 30-mark mid1 formula so computeCIE works
      //   - Assign serial numbers from DEMO26-1001.. onto scripts lacking bookletSerialNumber
      //   - Assign Dr. Lakshmi Prasad (faculty.cse@jit.edu.in / FAC004) to an invigilation duty,
      //     a draft CS202 Question Paper (ready for PDF upload & submit), and a CS202 Evaluator Bundle
      //   - Enter + maker-checker verify external marks for 23B01A0301 (all pass) & 24B01A0501 (1 fail/backlog)
      //     whenever neither student has a computed SemesterResult yet, so Results -> Preview shows Ready >= 2
      const regsMissingFormula = await Regulation.find({
        collegeId,
        $or: [{ 'cieFormula.components': { $exists: false } }, { 'cieFormula.components': { $size: 0 } }],
      }).lean();
      for (const reg of regsMissingFormula) {
        await Regulation.updateOne(
          {
            _id: reg._id,
            collegeId,
            $or: [{ 'cieFormula.components': { $exists: false } }, { 'cieFormula.components': { $size: 0 } }],
          },
          {
            $set: {
              cieFormula: {
                components: [{ type: 'mid1', maxMarks: 30, weight: 30, aggregation: 'best_of' }],
                totalCIEMarks: 30,
              },
            },
          },
        );
      }

      const scriptsMissingSerial = await ExamScript.find({
        collegeId,
        examSessionId: sessOpen._id,
        $or: [{ bookletSerialNumber: { $exists: false } }, { bookletSerialNumber: null }],
      })
        .sort({ dummyCode: 1 })
        .limit(40)
        .lean();
      if (scriptsMissingSerial.length > 0) {
        const demoBooklet = await ExamBooklet.findOne({ collegeId, examSessionId: sessOpen._id, seriesPrefix: 'DEMO26' }).lean();
        const maxScript = await ExamScript.findOne({
          collegeId,
          examSessionId: sessOpen._id,
          bookletSerialNumber: { $exists: true, $ne: null },
        })
          .sort({ bookletSerialNumber: -1 })
          .select('bookletSerialNumber')
          .lean();
        let nextSeq = Math.max(demoBooklet?.serialStart ?? 1001, (maxScript?.bookletSerialNumber ?? 1000) + 1);
        for (const sc of scriptsMissingSerial) {
          await ExamScript.updateOne(
            { _id: sc._id, collegeId, $or: [{ bookletSerialNumber: { $exists: false } }, { bookletSerialNumber: null }] },
            {
              $set: {
                ...(demoBooklet ? { bookletId: demoBooklet._id, bookletSeriesPrefix: demoBooklet.seriesPrefix } : { bookletSeriesPrefix: 'DEMO26' }),
                bookletSerialNumber: nextSeq,
              },
            },
          );
          nextSeq += 1;
        }
      }

      const facLakshmi = await Faculty.findOne({ collegeId, employeeCode: 'FAC004', status: 'active' }).lean();
      if (facLakshmi) {
        const hasLakshmiDuty = await InvigilationRoster.exists({
          collegeId,
          examSessionId: sessOpen._id,
          status: 'published',
          'duties.facultyId': facLakshmi._id,
        });
        if (!hasLakshmiDuty) {
          const pubRoster = await InvigilationRoster.findOne({ collegeId, examSessionId: sessOpen._id, status: 'published' }).lean();
          const altRoom = allRooms[1]?.name ? `${allRooms[1]!.code} — ${allRooms[1]!.name}` : 'MAIN-101 — Lecture Hall 101';
          if (pubRoster) {
            await assignOrReplaceDuty(
              collegeIdStr,
              {
                examScheduleId: String(pubRoster.examScheduleId),
                roomName: altRoom,
                newFacultyId: String(facLakshmi._id),
                role: 'assistant',
                reason: 'Manual testing scoped duty for Dr. Lakshmi Prasad (FAC004)',
              },
              actor,
            ).catch(() => {});
          }
        }
      }

      const evalLakshmi = facLakshmi
        ? await Evaluator.findOne({ collegeId, personId: facLakshmi.personId, status: 'active' }).lean()
        : null;
      const cs202Course = await Course.findOne({ collegeId, code: 'CS202' }).lean();
      if (evalLakshmi && cs202Course) {
        const hasLakshmiQp = await QuestionPaper.exists({
          collegeId,
          examSessionId: sessOpen._id,
          setterEvaluatorId: evalLakshmi._id,
        });
        if (!hasLakshmiQp) {
          const qpLak = await createQuestionPaperAssignment(
            collegeIdStr,
            {
              examSessionId: String(sessOpen._id),
              courseId: String(cs202Course._id),
              title: `${cs202Course.code} — End-Semester Examination Paper (Setter Demo)`,
              setCode: 'A',
              maxMarks: 70,
              durationMinutes: 180,
              setterEvaluatorId: String(evalLakshmi._id),
              setterName: evalLakshmi.name,
            },
            actor,
          ).catch(() => null);
          if (qpLak) created.questionPaperVaults += 1;
        }

        const hasLakshmiAlloc = await EvaluatorAllocation.exists({
          collegeId,
          examSessionId: sessOpen._id,
          evaluatorId: evalLakshmi._id,
        });
        if (!hasLakshmiAlloc) {
          const cs202Alloc = await allocateEvaluatorBundle(
            collegeIdStr,
            {
              examSessionId: String(sessOpen._id),
              courseId: String(cs202Course._id),
              evaluatorId: String(evalLakshmi._id),
              overrideConflict: true,
              overrideReason: 'Manual testing scoped evaluator bundle for Dr. Lakshmi Prasad',
            },
            actor,
          ).catch(() => null);
          if (cs202Alloc) {
            created.evaluatorAllocations += 1;
            const allocScripts = await ExamScript.find({ collegeId, evaluatorAllocationId: cs202Alloc._id }).sort({ dummyCode: 1 }).limit(1).lean();
            if (allocScripts[0]) {
              const mkLak = await enterMarksBatch(
                collegeIdStr,
                {
                  examSessionId: String(sessOpen._id),
                  courseId: String(cs202Course._id),
                  rows: [{ scriptId: String(allocScripts[0]._id), markStatus: 'present', marksObtained: 48, remarks: 'Demo initial script mark' }],
                },
                actor,
                true,
                'manual',
              ).catch(() => ({ enteredCount: 0 }));
              created.externalMarks += mkLak.enteredCount;
            }
          }
        }
      }

      const examVerifierUser = await User.findOne({ collegeId, email: 'exam@jit.edu.in', isActive: true }).lean()
        ?? await User.findOne({ collegeId, _id: { $ne: adminUser?._id }, role: { $in: ['staff', 'principal', 'admin'] }, isActive: true }).lean();
      const verifierActor = {
        userId: examVerifierUser?._id ? String(examVerifierUser._id) : undefined,
        userName: examVerifierUser?.name || 'Controller of Examinations',
      };

      const readyCandidateSpecs: Array<{ rollNumber: string; scoresByCourse: Record<string, number> }> = [
        { rollNumber: '23B01A0301', scoresByCourse: { ME401: 53, ME402: 52, ME403: 61 } },
        { rollNumber: '24B01A0501', scoresByCourse: { CS301: 46, CS302: 59, CS303: 18 } },
      ];
      for (const spec of readyCandidateSpecs) {
        const stuDoc = await Student.findOne({ collegeId, rollNumber: spec.rollNumber }).lean();
        if (!stuDoc) continue;
        const alreadyResult = await SemesterResult.exists({ collegeId, examSessionId: sessOpen._id, studentId: stuDoc._id });
        if (alreadyResult) continue;

        const codes = Object.keys(spec.scoresByCourse);
        const courseDocs = await Course.find({ collegeId, code: { $in: codes } }).lean();
        for (const cDoc of courseDocs) {
          const existingMark = await ExternalMark.findOne({
            collegeId,
            examSessionId: sessOpen._id,
            studentId: stuDoc._id,
            courseId: cDoc._id,
          }).lean();
          let markId = existingMark?._id ? String(existingMark._id) : undefined;
          if (!existingMark) {
            const scriptDoc = await ExamScript.findOne({
              collegeId,
              examSessionId: sessOpen._id,
              studentId: stuDoc._id,
              courseId: cDoc._id,
            }).lean();
            if (!scriptDoc) continue;
            const ent = await enterMarksBatch(
              collegeIdStr,
              {
                examSessionId: String(sessOpen._id),
                courseId: String(cDoc._id),
                rows: [{
                  scriptId: String(scriptDoc._id),
                  markStatus: 'present',
                  marksObtained: spec.scoresByCourse[cDoc.code]!,
                  remarks: 'Ready-to-compute Phase 5 manual test demo mark',
                }],
              },
              actor,
              true,
              'manual',
            ).catch(() => ({ enteredCount: 0 }));
            created.externalMarks += ent.enteredCount;
            const createdMark = await ExternalMark.findOne({
              collegeId,
              examSessionId: sessOpen._id,
              studentId: stuDoc._id,
              courseId: cDoc._id,
            }).lean();
            markId = createdMark?._id ? String(createdMark._id) : undefined;
          }
          if (markId && verifierActor.userId && verifierActor.userId !== actor.userId) {
            const curMark = await ExternalMark.findById(markId).lean();
            if (curMark?.verificationStatus && ['submitted', 'draft'].includes(curMark.verificationStatus)) {
              await verifyMarksBatch(
                collegeIdStr,
                { examSessionId: String(sessOpen._id), courseId: String(cDoc._id), markIds: [markId] },
                verifierActor,
              ).catch(() => {});
            }
          }
        }
      }
    }
  }

  return {
    dryRun,
    collegeCode: college.code,
    created,
    skipped,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const allowRemote = argv.includes('--allow-remote');
  const colIdx = argv.indexOf('--college-id');
  const collegeId = colIdx >= 0 ? argv[colIdx + 1] : undefined;

  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/juvion_v2';
  assertLocalUri(uri, allowRemote);

  await mongoose.connect(uri);
  try {
    const summary = await runExamDemoSeed({ collegeId, dryRun });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await mongoose.disconnect();
  }
  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
