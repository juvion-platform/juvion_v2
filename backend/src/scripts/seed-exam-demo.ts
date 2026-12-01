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
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
