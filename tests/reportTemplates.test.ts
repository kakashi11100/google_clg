/**
 * Comprehensive verification tests for KTU course metadata, name cleanup, data audit migration,
 * cross-batch protection, Match Review proposals, and Report Templates 1–5.
 * Run with: npx tsx --test tests/reportTemplates.test.ts
 */

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  computeAcademicYearForBatchSem,
  normalizeAcademicYearFull,
  resolveSubjectSemesterAndBranch,
  stripTrailingGradesFromStudentName,
} from '../src/services/ktuCourseUtils';
import { parsePdfTextAndIngest } from '../src/services/pdfParser';
import { validateAndBuildPreview } from '../src/services/studentListParser';
import { buildTemplate1Spec } from '../src/services/reportLayoutSpec';
import { dbService } from '../src/services/db';

const ADMIN_USER = { id: 'u_test_admin', name: 'Test Admin', role: 'admin' as const };

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

// Install in-memory localStorage for migration tests in Node
const memStorage = createMemoryStorage();
Object.defineProperty(globalThis, 'localStorage', {
  value: memStorage,
  configurable: true,
});

beforeEach(() => {
  memStorage.clear();
  dbService.clearAllData();
});

test('1. Student name trailing grade stripping preserves initials and cleans all 6 user-reported cases', () => {
  assert.equal(stripTrailingGradesFromStudentName('ANTO P B FE FE FE FE'), 'ANTO P B');
  assert.equal(stripTrailingGradesFromStudentName('ASHOK V J F F F F F B FE'), 'ASHOK V J');
  assert.equal(stripTrailingGradesFromStudentName('ABEL BOSCO FE FE FE FE FE FE FE'), 'ABEL BOSCO');
  assert.equal(stripTrailingGradesFromStudentName('AKASH SUNIL FE F FE FE F AB FE'), 'AKASH SUNIL');
  assert.equal(stripTrailingGradesFromStudentName('MEERA KRISHNA M S FE FE F FE F'), 'MEERA KRISHNA M S');
  assert.equal(stripTrailingGradesFromStudentName('ATHISAY S PONNETH P F FE FE'), 'ATHISAY S PONNETH');
  // Legitimate initials stay intact when not part of trailing grades, while single non-grade initial stays before grade cluster
  assert.equal(stripTrailingGradesFromStudentName('RAHUL M S'), 'RAHUL M S');
  assert.equal(stripTrailingGradesFromStudentName('ARJUN P'), 'ARJUN P');
  assert.equal(stripTrailingGradesFromStudentName('ARJUN M Absent TBP*'), 'ARJUN M');
});

test('2. Course semester/branch resolution & Academic Year schedule work without defaulting unknown to S1', () => {
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 1), '2023-2024');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 2), '2023-2024');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 3), '2024-2025');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 5), '2025-2026');
  assert.equal(computeAcademicYearForBatchSem('2023-2027', 8), '2026-2027');
  assert.equal(normalizeAcademicYearFull('2025-26'), '2025-2026');

  const mat101 = resolveSubjectSemesterAndBranch('MAT101', {
    currentSemester: 'Unknown',
    currentBranch: 'UNASSIGNED',
  });
  assert.equal(mat101.semester, 1);
  assert.equal(mat101.branchCode, 'COMMON');

  const cyt100 = resolveSubjectSemesterAndBranch('CYT100', {
    currentSemester: 1,
    currentBranch: 'UNASSIGNED',
  });
  assert.equal(cyt100.branchCode, 'COMMON');

  // 3xx course wrongly saved in S1 gets corrected to valid S5/S6 & ME branch
  const met301 = resolveSubjectSemesterAndBranch('MET301', {
    currentSemester: 1,
    currentBranch: 'UNASSIGNED',
  });
  assert.equal(met301.branchCode, 'ME');
  assert.ok(met301.semester === 5 || met301.semester === 6);

  // Truly unknown course code never silently defaults to semester 1
  const unknownCourse = resolveSubjectSemesterAndBranch('ZZZ999', {
    currentSemester: 'Unknown',
    currentBranch: 'UNASSIGNED',
  });
  assert.equal(unknownCourse.semester, 'Unknown');
});

test('3. Parsers ingest spaced Course Book IDs, dash-padded Grade Cards, and multi-branch Result Sheets cleanly', () => {
  // Course Book with spaced KTU faculty ID and MET201
  const courseBookText = [
    'Course Book Details For 2023-2024',
    'Branch: MECHANICAL ENGINEERING Semester: S3 Academic Year 2023-2024',
    'Slot A',
    'Course Code MET201',
    'Course Name MECHANICS OF SOLIDS',
    'Name of Faculty: Course Name MECHANICS OF SOLIDS QP Setter Dr. Rajesh K (KTU-F 1042) 9847012345 rajesh@nirmala.ac.in',
  ].join('\n');

  const cbRes = parsePdfTextAndIngest({
    fileName: 'ME_S3_CourseBook.pdf',
    fileHash: sha256(courseBookText),
    fileSize: 1024,
    text: courseBookText,
    adminUser: ADMIN_USER,
  });
  assert.equal(cbRes.fileType, 'course_book');
  assert.equal(cbRes.recordsParsed, 1);

  const teacher = dbService.getTeachers()[0];
  assert.equal(teacher.name, 'Dr. Rajesh K');
  assert.equal(teacher.ktuFacultyId, 'KTU-F1042');
  assert.equal(teacher.departmentCode, 'ME');

  // Grade Card for 2023-2027 S1 (with dashes and trailing grades)
  const gradeCardText = [
    'APJ ABDUL KALAM TECHNOLOGICAL UNIVERSITY',
    'Semester Grade Card Report',
    'Branch: COMPUTER SCIENCE AND ENGINEERING Semester: S1 Exam Month: January 2024',
    'MAT101 PHT100 EST100 EST130 HUN101 PHL120 ESL120 CYL120',
    'NIE23CS001-ANTO P B FE FE F F P B C - 12.0 12.0 5.40 5.40',
    'NIE23CS002-MEERA KRISHNA M S B+ A B A+ O A A+ B 20.0 20.0 8.50 8.50',
  ].join('\n');

  // When students are not yet in Excel list, Grade Card safely queues cleaned names in Match Review
  const gcUnseeded = parsePdfTextAndIngest({
    fileName: 'CS_2023_S1_GradeCard_unseeded.pdf',
    fileHash: sha256(gradeCardText + '_unseeded'),
    fileSize: 2048,
    text: gradeCardText,
    adminUser: ADMIN_USER,
  });
  assert.equal(gcUnseeded.recordsParsed, 2);
  assert.equal(gcUnseeded.queuedForReview, 2);
  const reviewItems = dbService.getPdfReviewQueue();
  assert.equal(reviewItems.find((q) => q.registerNumber === 'NIE23CS001')?.studentName, 'ANTO P B');
  assert.equal(reviewItems.find((q) => q.registerNumber === 'NIE23CS002')?.studentName, 'MEERA KRISHNA M S');

  // Seed students (as uploaded from Excel master list) and ingest Grade Card + multi-branch Result Sheet
  dbService.addIngestedData({
    students: [
      {
        id: 'stu_23cs1',
        registerNumber: 'NIE23CS001',
        name: 'ANTO P B',
        branchCode: 'CS',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 'stu_23cs2',
        registerNumber: 'NIE23CS002',
        name: 'MEERA KRISHNA M S',
        branchCode: 'CS',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 'stu_23me1',
        registerNumber: 'NIE23ME001',
        name: 'KIRAN DAS',
        branchCode: 'ME',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
    ],
    file: {
      id: 'seed_2023',
      fileName: 'seed_2023.xlsx',
      fileHash: sha256('seed_2023'),
      fileType: 'student_list',
      sizeBytes: 256,
      recordsParsed: 3,
      status: 'success',
      uploadedAt: new Date().toISOString(),
    },
    adminUser: ADMIN_USER,
  });

  const gcRes = parsePdfTextAndIngest({
    fileName: 'CS_2023_S1_GradeCard.pdf',
    fileHash: sha256(gradeCardText),
    fileSize: 2048,
    text: gradeCardText,
    adminUser: ADMIN_USER,
  });
  assert.equal(gcRes.recordsParsed, 2);
  assert.equal(gcRes.matchedExisting, 2);

  const s1RegularAttempts = dbService.getAttempts().filter((a) => a.registerNumber === 'NIE23CS001');
  assert.equal(s1RegularAttempts.length, 7); // '-' slot skipped
  assert.ok(s1RegularAttempts.every((a) => a.academicYear === '2023-2024'));

  // Result Sheet with multiple branch sections & (S, FE)
  const resultSheetText = [
    'B.Tech S1 (S, FE) Exam May 2024 (2019 Scheme)',
    'COMPUTER SCIENCE & ENGINEERING [Full Time]',
    'NIE23CS001 MAT101(B), PHT100(C)',
    'MECHANICAL ENGINEERING [Full Time]',
    'NIE23ME001 EST100(F)',
  ].join('\n');

  parsePdfTextAndIngest({
    fileName: 'S1_Supp_May2024.pdf',
    fileHash: sha256(resultSheetText),
    fileSize: 1024,
    text: resultSheetText,
    adminUser: ADMIN_USER,
  });

  const csSupp = dbService.getAttempts().find(
    (a) => a.registerNumber === 'NIE23CS001' && a.subjectCode === 'MAT101' && a.attemptType === 'supplementary'
  );
  assert.ok(csSupp);
  const meSupp = dbService.getAttempts().find(
    (a) => a.registerNumber === 'NIE23ME001' && a.subjectCode === 'EST100'
  );
  assert.ok(meSupp);
});

test('4. Automatic data audit migration saves pre-migration backup, fixes dirty names/subjects/AY/teacher-depts, and inspects NIE19MC003 non-destructively', () => {
  const dirtyBackup = {
    students: [
      {
        id: 'stu_anto',
        registerNumber: 'NIE23CS001',
        name: 'ANTO P B FE FE FE FE',
        branchCode: 'CS',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 1,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: { 1: 1 },
      },
      {
        id: 'stu_ashok',
        registerNumber: 'NIE22ME010',
        name: 'ASHOK V J F F F F F B FE',
        branchCode: 'ME',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 1,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: { 1: 1 },
      },
      {
        id: 'stu_me_peer',
        registerNumber: 'NIE22ME011',
        name: 'MEERA KRISHNA M S',
        branchCode: 'ME',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 7.5,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 'stu_lateral_pdf',
        registerNumber: 'LNIE22MC026',
        name: 'Student LNIE22MC026',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral',
        currentCgpa: 7.2,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 'stu_lateral_pending',
        registerNumber: 'PENDING-MC-26',
        admissionNumber: '23LMC026',
        name: 'RAHUL KRISHNAN',
        branchCode: 'MC',
        batchName: '2023-2027',
        admissionType: 'lateral',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 'stu_abhinav_cross',
        registerNumber: 'NIE19MC003',
        admissionNumber: '22MC003',
        name: 'ABHINAV M B',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 6.5,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
    ],
    subjects: [
      {
        id: 'sub_mat101',
        code: 'MAT101',
        name: 'MAT101',
        semester: 1,
        credits: 4,
        scheme: '2019',
        isLab: false,
        branchCode: 'UNASSIGNED',
      },
      {
        id: 'sub_met301',
        code: 'MET301',
        name: 'MET301',
        semester: 1,
        credits: 4,
        scheme: '2019',
        isLab: false,
        branchCode: 'UNASSIGNED',
      },
    ],
    teachers: [
      {
        id: 't_me',
        name: 'Prof. Suresh Babu',
        ktuFacultyId: 'KTU-F9001',
        departmentCode: 'CS',
        email: '',
        phone: '',
        isActive: true,
      },
    ],
    allocations: [
      {
        id: 'alloc_met301',
        subjectCode: 'MET301',
        subjectName: 'MECHANICS OF MACHINERY',
        teacherId: 't_me',
        branchCode: 'ME',
        semester: 5,
        batchName: '2022-2026',
        academicYear: 'Unassigned',
        isMainFaculty: true,
        isQpSetter: true,
      },
    ],
    attempts: [
      {
        id: 'att_23s1',
        studentId: 'stu_anto',
        registerNumber: 'NIE23CS001',
        subjectCode: 'MAT101',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'January 2024',
        academicYear: '2022-2023',
        grade: 'P',
        gradePoint: 5,
        isPass: true,
      },
      {
        id: 'att_met301_supp',
        studentId: 'stu_ashok',
        registerNumber: 'NIE22ME010',
        subjectCode: 'MET301',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'supplementary',
        examMonthYear: 'May 2025',
        academicYear: '2024-2025',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      {
        id: 'att_met301_peer_reg',
        studentId: 'stu_me_peer',
        registerNumber: 'NIE22ME011',
        subjectCode: 'MET301',
        semester: 5,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Nov 2024',
        academicYear: '2024-2025',
        grade: 'A',
        gradePoint: 8.5,
        isPass: true,
      },
      {
        id: 'att_unknown_supp',
        studentId: 'stu_ashok',
        registerNumber: 'NIE22ME010',
        subjectCode: 'MET399',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'supplementary',
        examMonthYear: 'May 2025',
        academicYear: '2024-2025',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      {
        id: 'att_abhinav_s1',
        studentId: 'stu_abhinav_cross',
        registerNumber: 'NIE19MC003',
        subjectCode: 'MAT101',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Dec 2019',
        academicYear: '2019-2020',
        grade: 'C',
        gradePoint: 5.5,
        isPass: true,
      },
    ],
  };

  const restored = dbService.restoreFromBackupJson(JSON.stringify(dirtyBackup), ADMIN_USER);
  assert.equal(restored.ok, true);

  // Backup snapshot must be saved in localStorage BEFORE migration
  const savedBackup = memStorage.getItem('KTU_DATA_AUDIT_MIGRATION_BACKUP_V2');
  assert.ok(savedBackup && savedBackup.includes('ANTO P B FE FE FE FE'));

  // Cleaned names
  assert.equal(dbService.getStudents().find((s) => s.id === 'stu_anto')?.name, 'ANTO P B');
  assert.equal(dbService.getStudents().find((s) => s.id === 'stu_ashok')?.name, 'ASHOK V J');

  // Subjects resolved
  const mat101 = dbService.getSubjects().find((s) => s.code === 'MAT101');
  assert.equal(mat101?.branchCode, 'COMMON');
  assert.equal(mat101?.name, 'LINEAR ALGEBRA AND CALCULUS');

  const met301 = dbService.getSubjects().find((s) => s.code === 'MET301');
  assert.equal(met301?.semester, 5);
  assert.equal(met301?.branchCode, 'ME');

  // 2023-2027 S1 AY corrected from 2022-2023 -> 2023-2024
  const att23 = dbService.getAttempts().find((a) => a.id === 'att_23s1');
  assert.equal(att23?.academicYear, '2023-2024');

  // Supplementary MET301 backlog moved from S1 -> S5 via batch regular mode; MET399 (zero regular attempts) -> 'Unknown'
  const attMet = dbService.getAttempts().find((a) => a.id === 'att_met301_supp');
  assert.equal(attMet?.semester, 5);
  const attUnk = dbService.getAttempts().find((a) => a.id === 'att_unknown_supp');
  assert.equal(attUnk?.semester, 'Unknown');
  assert.equal(dbService.getUnresolvedSupplementaryAttempts().some((u) => u.attemptId === 'att_unknown_supp'), true);
  const ashok = dbService.getStudents().find((s) => s.id === 'stu_ashok');
  assert.equal(ashok?.backlogsBySemester[1] || 0, 0);
  assert.equal(ashok?.backlogsBySemester[5], 1);
  assert.equal(ashok?.totalBacklogs, 2); // 1 in S5 + 1 Unknown

  // Teacher department derived from ME allocations
  const prof = dbService.getTeachers().find((t) => t.id === 't_me');
  assert.equal(prof?.departmentCode, 'ME');

  // NIE19MC003 preserved non-destructively + reported in notice crossBatchEvidence
  const abhinav = dbService.getStudents().find((s) => s.registerNumber === 'NIE19MC003');
  assert.ok(abhinav);
  assert.equal(abhinav?.batchName, '2022-2026');
  const notice = dbService.getDataAuditMigrationNotice();
  assert.ok(notice);
  assert.equal(notice?.crossBatchEvidence.some((ev) => ev.registerNumber === 'NIE19MC003'), true);

  // Lateral placeholder LNIE22MC026 surfaced in Match Review while staying in own 2022-2026 batch & MC branch
  const proposals = dbService.getExistingPendingMatchProposals();
  const latProposal = proposals.find((p) => p.pendingStudent.registerNumber === 'PENDING-MC-26');
  assert.ok(latProposal);
  assert.ok(latProposal?.candidates.some((c) => c.registerNumber === 'LNIE22MC026'));
  assert.equal(dbService.getStudents().find((s) => s.id === 'stu_lateral_pdf')?.batchName, '2022-2026');

  // Cross-batch exact-name Excel upload must route to 'review' (conflict) instead of silently linking
  const preview = validateAndBuildPreview(
    {
      fileName: 'mc_2022_list.xlsx',
      fileSize: 512,
      fileHash: sha256('mc_2022_list'),
      sheetNames: ['Sheet1'],
      headers: ['Admission No', 'Student Name', 'Branch', 'Batch'],
      rawRows: [
        {
          sheetName: 'Sheet1',
          excelRowNumber: 2,
          data: {
            'Admission No': '22MC099',
            'Student Name': 'ABHINAV M B',
            Branch: 'MC',
            Batch: '2023-2027',
          },
        },
      ],
      detectedMapping: {
        admissionNumber: 'Admission No',
        studentName: 'Student Name',
        branch: 'Branch',
        batch: 'Batch',
      },
      needsMapping: false,
    },
    {
      admissionNumber: 'Admission No',
      studentName: 'Student Name',
      branch: 'Branch',
      batch: 'Batch',
    }
  );
  assert.equal(preview.rows[0].status, 'review');
  assert.equal(preview.rows[0].reviewType, 'conflict');
});

test('5. Templates 1–5 produce accurate, deduplicated, non-double-counted reports across all required invariants', () => {
  const backup = {
    students: [
      // 2022-2026 (S7/S8 in AY 2025-26, and S8 cohort in T4)
      {
        id: 's_22cs1',
        registerNumber: 'NIE22CS001',
        name: 'AARON THOMAS',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 8.6,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_22cs2',
        registerNumber: 'NIE22CS002',
        name: 'DIVYA NAIR',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 6.2,
        totalBacklogs: 1,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: { 5: 1 },
      },
      {
        id: 's_22me1',
        registerNumber: 'NIE22ME001',
        name: 'KIRAN DAS',
        branchCode: 'ME',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 8.1,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'graduated',
        backlogsBySemester: {},
      },
      // Duplicate PENDING placeholder that should be excluded from T2, T3, T4, T5
      {
        id: 's_pending_dup',
        registerNumber: 'PENDING-CS-1',
        admissionNumber: '22CS001',
        name: 'AARON THOMAS',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      // 2023-2027 (S5/S6 in AY 2025-26)
      {
        id: 's_23ad1',
        registerNumber: 'NIE23AD001',
        name: 'NEHA VARGHESE',
        branchCode: 'AD',
        batchName: '2023-2027',
        admissionType: 'regular',
        currentCgpa: 8.4,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: {},
      },
      // 2024-2028 (S3/S4 in AY 2025-26)
      {
        id: 's_24cy1',
        registerNumber: 'NIE24CY001',
        name: 'ROHAN GEORGE',
        branchCode: 'CY',
        batchName: '2024-2028',
        admissionType: 'regular',
        currentCgpa: 7.9,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: {},
      },
      // 2025-2029 (S1/S2 in AY 2025-26)
      {
        id: 's_25me1',
        registerNumber: 'NIE25ME001',
        name: 'VISHNU PRASAD',
        branchCode: 'ME',
        batchName: '2025-2029',
        admissionType: 'regular',
        currentCgpa: 8.0,
        totalBacklogs: 0,
        totalCoursesRegistered: 1,
        status: 'active',
        backlogsBySemester: {},
      },
    ],
    subjects: [
      { id: 'sub1', code: 'CST402', name: 'DISTRIBUTED COMPUTING', semester: 8, credits: 3, scheme: '2019', isLab: false, branchCode: 'CS' },
      { id: 'sub2', code: 'MET402', name: 'MECHATRONICS', semester: 8, credits: 3, scheme: '2019', isLab: false, branchCode: 'ME' },
      { id: 'sub3', code: 'MAT101', name: 'LINEAR ALGEBRA AND CALCULUS', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'COMMON' },
      { id: 'sub4', code: 'PHT110', name: 'ENGINEERING PHYSICS B', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'COMMON' },
      { id: 'sub5', code: 'CST301', name: 'FORMAL LANGUAGES', semester: 5, credits: 4, scheme: '2019', isLab: false, branchCode: 'CS' },
    ],
    teachers: [
      { id: 't1', name: 'Mrs. Soumya K Nair', ktuFacultyId: 'KTU-F201', departmentCode: 'CS', email: '', phone: '', isActive: true },
    ],
    allocations: [
      {
        id: 'al_with_res',
        subjectCode: 'CST402',
        subjectName: 'DISTRIBUTED COMPUTING',
        teacherId: 't1',
        branchCode: 'CS',
        semester: 8,
        batchName: '2022-2026',
        academicYear: '2025-2026',
        isMainFaculty: true,
        isQpSetter: true,
      },
      {
        id: 'al_empty',
        subjectCode: 'CST301',
        subjectName: 'FORMAL LANGUAGES',
        teacherId: 't1',
        branchCode: 'CS',
        semester: 5,
        batchName: '2024-2028',
        academicYear: '2026-2027',
        isMainFaculty: true,
        isQpSetter: false,
      },
    ],
    attempts: [
      // 2022-2026 S8 regular
      { id: 'a1', studentId: 's_22cs1', registerNumber: 'NIE22CS001', subjectCode: 'CST402', semester: 8, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'A', gradePoint: 8.5, isPass: true },
      { id: 'a2', studentId: 's_22cs2', registerNumber: 'NIE22CS002', subjectCode: 'CST402', semester: 8, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'B', gradePoint: 7.0, isPass: true },
      // Supplementary attempt in S5 for DIVYA NAIR
      { id: 'a2_s5', studentId: 's_22cs2', registerNumber: 'NIE22CS002', subjectCode: 'CST301', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2024', academicYear: '2024-2025', grade: 'F', gradePoint: 0, isPass: false },
      { id: 'a3', studentId: 's_22me1', registerNumber: 'NIE22ME001', subjectCode: 'MET402', semester: 8, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'May 2026', academicYear: '2025-2026', grade: 'A+', gradePoint: 9.0, isPass: true },
      // 2023-2027 S5 regular
      { id: 'a4', studentId: 's_23ad1', registerNumber: 'NIE23AD001', subjectCode: 'ADT301', semester: 5, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'B+', gradePoint: 8.0, isPass: true },
      // 2024-2028 S3 regular
      { id: 'a5', studentId: 's_24cy1', registerNumber: 'NIE24CY001', subjectCode: 'CYT201', semester: 3, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'A', gradePoint: 8.5, isPass: true },
      // 2025-2029 S1 regular (with an extra duplicate subject attempt row to confirm dedup)
      { id: 'a6', studentId: 's_25me1', registerNumber: 'NIE25ME001', subjectCode: 'MAT101', semester: 1, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'A', gradePoint: 8.5, isPass: true },
      { id: 'a7', studentId: 's_25me1', registerNumber: 'NIE25ME001', subjectCode: 'PHT110', semester: 1, attemptNumber: 1, attemptType: 'regular', examMonthYear: 'Dec 2025', academicYear: '2025-2026', grade: 'B+', gradePoint: 8.0, isPass: true },
    ],
  };

  assert.equal(dbService.restoreFromBackupJson(JSON.stringify(backup), ADMIN_USER).ok, true);

  // Template 1: omits Registered === 0 row (CST301) and reports omission note
  const t1 = dbService.getFacultyPerformanceHistory('t1');
  assert.ok(t1);
  assert.equal(t1?.rows.length, 1);
  assert.equal(t1?.rows[0].courseCode, 'CST402');
  assert.equal(t1?.rows[0].registered, 2);
  assert.equal(t1?.omittedNoResultsCount, 1);
  assert.ok(t1?.omittedCourseNote.includes('CST301'));
  const t1Spec = buildTemplate1Spec(t1!);
  const row4 = t1Spec.rows.find((r) => r.rowIndex === 4);
  assert.ok(String(row4?.cells[1]?.value || '').includes('CST301'));

  // Template 2: CS before ME ordering, S5 backlog placed in s5 (not s1), PENDING-CS-1 excluded
  const t2 = dbService.getSupplementaryStatus('2022-2026');
  assert.equal(t2.rows.length, 3);
  assert.deepEqual(
    t2.rows.map((r) => r.registerNumber),
    ['NIE22CS001', 'NIE22CS002', 'NIE22ME001']
  );
  const divyaRow = t2.rows.find((r) => r.registerNumber === 'NIE22CS002');
  assert.equal(divyaRow?.s1, 0);
  assert.equal(divyaRow?.s5, 1);

  // Template 3 for AY 2025-26: combined CS row when no division data exists (no double count!) + 4 cohorts
  const t3 = dbService.getProgramSemesterWise('2025-26');
  const csBlocks = t3.programBlocks.filter((b) => b.programName.includes('Computer Science'));
  assert.equal(csBlocks.length, 1);
  assert.ok(csBlocks[0].programName.includes('Section data missing'));
  const csS8 = csBlocks[0].rows.find((r) => r.batch === '2022-26' && r.semester === 'S8');
  assert.equal(csS8?.registered, 2);
  assert.equal(csS8?.passed, 2);

  const adS5 = t3.programBlocks.find((b) => b.programName.includes('Artificial'))?.rows.find((r) => r.batch === '2023-27' && r.semester === 'S5');
  const cyS3 = t3.programBlocks.find((b) => b.programName.includes('Cyber'))?.rows.find((r) => r.batch === '2024-28' && r.semester === 'S3');
  const meS1 = t3.programBlocks.find((b) => b.programName.includes('Mechanical'))?.rows.find((r) => r.batch === '2025-29' && r.semester === 'S1');
  assert.equal(adS5?.registered, 1);
  assert.equal(cyS3?.registered, 1);
  assert.equal(meS1?.registered, 1);

  // When CS division data exists (A Batch / B Batch), split cleanly without double counting
  dbService.updateStudentDetails('s_22cs1', { division: 'A Batch' }, ADMIN_USER);
  dbService.updateStudentDetails('s_22cs2', { division: 'B Batch' }, ADMIN_USER);
  const t3Split = dbService.getProgramSemesterWise('2025-26');
  const csA = t3Split.programBlocks.find((b) => b.programName === 'Computer Science Engg A Batch');
  const csB = t3Split.programBlocks.find((b) => b.programName === 'Computer Science Engg B Batch');
  assert.equal(csA?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S8')?.registered, 1);
  assert.equal(csB?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S8')?.registered, 1);

  // Template 4: contiguous 2012-2016..2022-2026 including 2017-2021 & 2018-2022; S8 regular & zero-supply match T3
  const t4 = dbService.getGraduationStatistics();
  const batches = t4.map((b) => b.batch);
  assert.ok(batches.includes('2012-2016'));
  assert.ok(batches.includes('2017-2021'));
  assert.ok(batches.includes('2018-2022'));
  assert.ok(batches.includes('2022-2026'));
  const b2022 = t4.find((b) => b.batch === '2022-2026');
  const csStat = b2022?.branchStats.find((s) => s.programCode === 'CS');
  assert.equal(csStat?.registeredS8, 2); // Matches T3 S8 CS total
  assert.equal(csStat?.graduatedZeroSupply, 1); // Only NIE22CS001 has 0 backlogs

  // Template 5: S1 ME 2025-2029 lists ONLY its S1 courses (MAT101, PHT110), NOT all DB subjects (excludes CST402, MET402, CST301)
  const t5 = dbService.getCourseWiseFacultyWisePerformance(1, 'Mechanical Engineering', 'ME', '2025-2029', '2025-2026');
  assert.deepEqual(
    t5.courseRows.map((r) => r.courseCode),
    ['MAT101', 'PHT110']
  );
  assert.equal(t5.overall.registered, 1);
  assert.ok(t5.courseRows.every((r) => r.registered <= 1));
});

test('6. V2 audit migration restores T3/T4/T1 totals, resolves supp via regular attempts, fixes T5 toppers/SUB9/PHT swap & lateral Match Review', () => {
  const meStudents = Array.from({ length: 12 }, (_, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    return {
      id: `s_me_${num}`,
      registerNumber: `NIE22ME${num}`,
      name: `ME STUDENT ${num}`,
      branchCode: 'ME',
      batchName: '2022-2026',
      admissionType: 'regular',
      currentCgpa: 0,
      totalBacklogs: 0,
      totalCoursesRegistered: 0,
      status: 'graduated',
      backlogsBySemester: {},
    };
  });

  const csStudents = [
    {
      id: 's_cs_001',
      registerNumber: 'NIE22CS001',
      name: 'CS TOPPER ONE',
      branchCode: 'CS',
      batchName: '2022-2026',
      admissionType: 'regular',
      currentCgpa: 6.0, // stale 6.0 fallback
      totalBacklogs: 0,
      totalCoursesRegistered: 0,
      status: 'graduated',
      backlogsBySemester: {},
    },
    {
      id: 's_cs_002',
      registerNumber: 'NIE22CS002',
      name: 'CS STUDENT TWO',
      branchCode: 'CS',
      batchName: '2022-2026',
      admissionType: 'regular',
      currentCgpa: 6.0,
      totalBacklogs: 0,
      totalCoursesRegistered: 0,
      status: 'graduated',
      backlogsBySemester: {},
    },
  ];

  const v2DirtyBackup = {
    batches: [
      { id: 'b22', name: '2022-2026', admissionYear: 2022, graduationYear: 2026, regulationScheme: '2019' },
      { id: 'b23', name: '2023-2027', admissionYear: 2023, graduationYear: 2027, regulationScheme: '2019' },
    ],
    students: [
      ...meStudents,
      ...csStudents,
      // Bare register number placeholders & lateral students
      {
        id: 's_lat_26',
        registerNumber: 'LNIE22MC026',
        name: 'LNIE22MC026',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral_entry',
        currentCgpa: 9.8, // must NOT appear in MC S1 toppers
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_lat_28',
        registerNumber: 'LNIE22MC028',
        name: 'LNIE22MC028',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral_entry',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_mc_reg_1',
        registerNumber: 'NIE22MC005',
        name: 'MC REGULAR TOPPER',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_pend_alex',
        registerNumber: 'PENDING-Nir/22/015/CSE',
        admissionNumber: 'Nir/22/015/CSE',
        name: 'ALEX T S',
        branchCode: 'CS',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 's_pend_abhinav',
        registerNumber: 'PENDING-22LMCTR 001',
        admissionNumber: '22LMCTR 001',
        name: 'ABHINAV B MENON',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'lateral_entry',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'active',
        backlogsBySemester: {},
      },
      {
        id: 's_ce_outsider',
        registerNumber: 'NIE22CE001',
        name: 'CE OUTSIDER',
        branchCode: 'CE',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 9.9,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
      {
        id: 's_cross_batch',
        registerNumber: 'NIE19MC003',
        name: 'ABHINAV M B',
        branchCode: 'MC',
        batchName: '2022-2026',
        admissionType: 'regular',
        currentCgpa: 0,
        totalBacklogs: 0,
        totalCoursesRegistered: 0,
        status: 'graduated',
        backlogsBySemester: {},
      },
    ],
    // Subjects ALL corrupted to semester: 1 (root cause that broke T3/T4/T1 & dumped 164 backlogs into S1)
    subjects: [
      { id: 'sub_met205', code: 'MET205', name: 'METALLURGY & MATERIAL SCIENCE', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'CS' },
      { id: 'sub_cst401', code: 'CST401', name: 'ARTIFICIAL INTELLIGENCE', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_cst402', code: 'CST402', name: 'DISTRIBUTED COMPUTING', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_pht100', code: 'PHT100', name: 'ENGINEERING PHYSICS A', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_cyt100', code: 'CYT100', name: 'ENGINEERING CHEMISTRY', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
      { id: 'sub_sub9', code: 'SUB9', name: 'JUNK ROW FROM PDF FOOTER', semester: 1, credits: 4, scheme: '2019', isLab: false, branchCode: 'UNASSIGNED' },
    ],
    teachers: [
      {
        id: 't_aswin',
        name: 'Mr Aswin N Varghese',
        ktuFacultyId: 'KTU-F1234',
        departmentCode: 'ME',
        email: '',
        phone: '',
        isActive: true,
      },
    ],
    allocations: [
      {
        id: 'alloc_aswin_met205',
        subjectCode: 'MET205',
        subjectName: 'METALLURGY & MATERIAL SCIENCE',
        teacherId: 't_aswin',
        branchCode: 'CS', // wrong branch
        semester: 1, // wrong sem
        batchName: '2022-2026',
        academicYear: '2022-2023', // wrong AY (must be 2023-2024 for 2022-2026 S3!)
        isMainFaculty: true,
        isQpSetter: true,
      },
    ],
    attempts: [
      // 12 ME 2022-2026 students take MET205 (S3 regular) -> gradePoints corrupted as 6
      ...meStudents.map((s, idx) => ({
        id: `att_met205_${idx}`,
        studentId: s.id,
        registerNumber: s.registerNumber,
        subjectCode: 'MET205',
        semester: 3,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Dec 2023',
        academicYear: '2023-2024',
        grade: 'A+',
        gradePoint: 6, // corrupt hardcoded 6
        isPass: true,
      })),
      // ME 2022-2026 S8 + S7 + S2 CYT100
      {
        id: 'att_me_s8',
        studentId: 's_me_001',
        registerNumber: 'NIE22ME001',
        subjectCode: 'MET402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'O',
        gradePoint: 6,
        isPass: true,
      },
      // CS 2022-2026 S7 & S8
      {
        id: 'att_cs1_s7',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'CST401',
        semester: 7,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Nov 2025',
        academicYear: '2025-2026',
        grade: 'O',
        gradePoint: 6,
        isPass: true,
      },
      {
        id: 'att_cs1_s8',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'CST402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'A+',
        gradePoint: 6,
        isPass: true,
      },
      {
        id: 'att_cs2_s8',
        studentId: 's_cs_002',
        registerNumber: 'NIE22CS002',
        subjectCode: 'CST402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'B',
        gradePoint: 6,
        isPass: true,
      },
      // S1 PHT100 regular + S2 CYT100 regular + CYT100 supplementary stuck at semester 1!
      {
        id: 'att_cs1_s1_pht',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jan 2023',
        academicYear: '2022-2023',
        grade: 'A',
        gradePoint: 8.5,
        isPass: true,
      },
      {
        id: 'att_cs1_s2_cyt_reg',
        studentId: 's_cs_001',
        registerNumber: 'NIE22CS001',
        subjectCode: 'CYT100',
        semester: 2,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jun 2023',
        academicYear: '2022-2023',
        grade: 'P',
        gradePoint: 5,
        isPass: true,
      },
      {
        id: 'att_cs2_s2_cyt_reg',
        studentId: 's_cs_002',
        registerNumber: 'NIE22CS002',
        subjectCode: 'CYT100',
        semester: 2,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jun 2023',
        academicYear: '2022-2023',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      {
        id: 'att_cs2_cyt_supp',
        studentId: 's_cs_002',
        registerNumber: 'NIE22CS002',
        subjectCode: 'CYT100',
        semester: 1, // corrupt S1 on supplementary!
        attemptNumber: 2,
        attemptType: 'supplementary',
        examMonthYear: 'Dec 2023',
        academicYear: '2023-2024',
        grade: 'F',
        gradePoint: 0,
        isPass: false,
      },
      // MC regular S1 vs Lateral S1 + Cross-batch NIE19MC003 S1
      {
        id: 'att_mc_reg_s1',
        studentId: 's_mc_reg_1',
        registerNumber: 'NIE22MC005',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jan 2023',
        academicYear: '2022-2023',
        grade: 'A+',
        gradePoint: 6,
        isPass: true,
      },
      {
        id: 'att_mc_lat_s1',
        studentId: 's_lat_26',
        registerNumber: 'LNIE22MC026',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Jan 2023',
        academicYear: '2022-2023',
        grade: 'O',
        gradePoint: 10,
        isPass: true,
      },
      {
        id: 'att_ce_s8',
        studentId: 's_ce_outsider',
        registerNumber: 'NIE22CE001',
        subjectCode: 'CET402',
        semester: 8,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'O',
        gradePoint: 10,
        isPass: true,
      },
      {
        id: 'att_cross_s1',
        studentId: 's_cross_batch',
        registerNumber: 'NIE19MC003',
        subjectCode: 'PHT100',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'Dec 2019',
        academicYear: '2019-2020',
        grade: 'B',
        gradePoint: 6.5,
        isPass: true,
      },
      // Junk SUB9 attempt
      {
        id: 'att_junk_sub9',
        studentId: 's_me_001',
        registerNumber: 'NIE22ME001',
        subjectCode: 'SUB9',
        semester: 1,
        attemptNumber: 1,
        attemptType: 'regular',
        examMonthYear: 'May 2026',
        academicYear: '2025-2026',
        grade: 'P',
        gradePoint: 5,
        isPass: true,
      },
    ],
  };

  const res = dbService.restoreFromBackupJson(JSON.stringify(v2DirtyBackup), ADMIN_USER);
  assert.equal(res.ok, true);

  // 1. Pre-migration backup + notice before/after stats
  const notice = dbService.getDataAuditMigrationNotice();
  assert.ok(notice);
  assert.ok(notice?.beforeStats && notice?.afterStats);
  assert.ok(notice!.removedJunkCourses.includes('SUB9'));
  assert.equal(dbService.getSubjects().some((s) => s.code === 'SUB9'), false);
  assert.equal(dbService.getAttempts().some((a) => a.subjectCode === 'SUB9'), false);

  // 2. Supplementary CYT100 resolved to S2 (not S1!), moving Template 2 backlog to S2
  const cytSubj = dbService.getSubjects().find((s) => s.code === 'CYT100');
  const phtSubj = dbService.getSubjects().find((s) => s.code === 'PHT100');
  assert.equal(cytSubj?.semester, 2);
  assert.equal(phtSubj?.semester, 1);
  assert.equal(dbService.getAttempts().find((a) => a.id === 'att_cs2_cyt_supp')?.semester, 2);
  const t2 = dbService.getSupplementaryStatus('2022-2026');
  const cs2Row = t2.rows.find((r) => r.registerNumber === 'NIE22CS002');
  assert.equal(cs2Row?.s1, 0);
  assert.equal(cs2Row?.s2, 1);

  // 3. Template 3 & Template 4 restored S7/S8 totals and match identically
  const t3 = dbService.getProgramSemesterWise('2025-26');
  const csBlock = t3.programBlocks.find((b) => b.programName.includes('Computer Science'));
  assert.equal(csBlock?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S7')?.registered, 1);
  assert.equal(csBlock?.rows.find((r) => r.batch === '2022-26' && r.semester === 'S8')?.registered, 2);
  const t4 = dbService.getGraduationStatistics();
  const b22 = t4.find((b) => b.batch === '2022-2026');
  assert.equal(b22?.branchStats.find((b) => b.programCode === 'CS')?.registeredS8, 2);
  assert.equal(b22?.branchStats.find((b) => b.programCode === 'ME')?.registeredS8, 1);

  // 4. Template 1 for Mr Aswin N Varghese restores MET205 (12 registered, 2023-24)
  const t1 = dbService.getFacultyPerformanceHistory('t_aswin');
  assert.ok(t1);
  assert.equal(t1?.rows.length, 1);
  assert.equal(t1?.rows[0].courseCode, 'MET205');
  assert.equal(t1?.rows[0].registered, 12);
  assert.equal(t1?.rows[0].ay, '2023-2024');

  // 5. Template 5: strict SGPA (O=10, A+=9, B=6.5, no 6.00 fallback), excludes SUB9 & CE outsider, excludes lateral LNIE22MC026 from S1 toppers
  const t5CsS8 = dbService.getCourseWiseFacultyWisePerformance(8, 'Computer Science & Engineering', 'CS', '2022-2026', '2025-2026');
  assert.equal(t5CsS8.toppers[0].name, 'CS TOPPER ONE');
  assert.equal(t5CsS8.toppers[0].sgpa, 9); // A+ = 9.0, NOT 6!

  const t5McS1 = dbService.getCourseWiseFacultyWisePerformance(1, 'Mechatronics Engineering', 'MC', '2022-2026', '2022-2023');
  assert.equal(t5McS1.toppers[0].name, 'MC REGULAR TOPPER'); // LNIE22MC026 excluded from S1 toppers!
  assert.equal(t5McS1.toppers.some((t) => t.name.includes('LNIE22MC026')), false);
  assert.equal(t5McS1.coursesWithoutAllocation.includes('PHT100'), true);

  // 6. Bare reg-no placeholders & non-standard PENDING-* records surfaced cleanly in Match Review
  const proposals = dbService.getExistingPendingMatchProposals();
  const alexProp = proposals.find((p) => p.pendingStudent.registerNumber === 'PENDING-Nir/22/015/CSE');
  const abhinavProp = proposals.find((p) => p.pendingStudent.registerNumber === 'PENDING-22LMCTR 001');
  assert.ok(alexProp);
  assert.ok(abhinavProp);
  assert.equal(abhinavProp?.candidates.some((c) => c.registerNumber === 'LNIE22MC026'), true);
  assert.equal(abhinavProp?.candidates.some((c) => c.registerNumber === 'LNIE22MC028'), true);

  // 7. NIE19MC003 untouched & listed in audit evidence
  assert.equal(dbService.getStudents().find((s) => s.registerNumber === 'NIE19MC003')?.batchName, '2022-2026');
  assert.equal(dbService.inspectCrossBatchMismatchEvidence().some((e) => e.registerNumber === 'NIE19MC003'), true);
});

