/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as pdfjsLib from 'pdfjs-dist';
import {
  dbService,
  detectBranchFromRegNo,
  detectBatchFromRegNo,
  normalizePersonName,
  cleanCorruptedFacultyName,
  cleanCourseNameNoise,
  mapBranchToken,
  KTU_STANDARD_SUBJECT_NAMES,
} from './db';
import {
  ResultAttempt,
  Teacher,
  TeacherAllocation,
  UploadedFile,
  Subject,
  BranchCode,
  StudentBranchCode,
} from '../types';

// Set pdfjs worker source
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;

export interface ParseResult {
  fileType: 'course_book' | 'semester_grade_card' | 'university_result' | 'student_list';
  recordsParsed: number;
  studentsAdded: number;
  attemptsAdded: number;
  teachersAdded: number;
  autoLinked?: number;
  matchedExisting?: number;
  queuedForReview?: number;
  warnings: string[];
  details?: string;
}

function detectBranchFromHeaderText(rawText: string): BranchCode | null {
  const upper = rawText.toUpperCase();
  if (upper.includes('ARTIFICIAL') || upper.includes('DATA SCIENCE') || /\bAD\b/.test(upper) || /\bAI\s*&\s*DS\b/.test(upper)) return 'AD';
  if (upper.includes('CYBER') || /\b(?:CY|CC)\b/.test(upper)) return 'CY';
  if (upper.includes('MECHATRONICS') || /\b(?:MC|MCTR)\b/.test(upper)) return 'MC';
  if (upper.includes('MECHANICAL') || /\bME\b/.test(upper)) return 'ME';
  if (upper.includes('CIVIL') || /\bCE\b/.test(upper)) return 'CE';
  if (upper.includes('ELECTRICAL') || /\bEEE\b/.test(upper)) return 'EEE';
  if (upper.includes('ELECTRONICS') || upper.includes('COMMUNICATION') || /\bECE\b/.test(upper)) return 'ECE';
  if (upper.includes('COMPUTER SCIENCE') || /\bCSE?\b/.test(upper)) return 'CS';
  const compact = upper.replace(/[^A-Z]/g, '');
  return mapBranchToken(compact);
}

function extractSubjectTitlesFromText(text: string): Map<string, string> {
  const titles = new Map<string, string>();
  // Pattern: CODE - TITLE or CODE : TITLE
  const pairRegex = /\b([A-Z]{2,4}[0-9]{3})\b\s*[-–:]\s*([A-Za-z][A-Za-z0-9\s,&\/\(\)\-]+?)(?=\s{2,}|\b[A-Z]{2,4}[0-9]{3}\b|Credit|Grade|Slot|Page|\n|$)/g;
  let m;
  while ((m = pairRegex.exec(text)) !== null) {
    const code = m[1].toUpperCase();
    const cleaned = cleanCourseNameNoise(m[2], code);
    if (cleaned && cleaned.toUpperCase() !== code && cleaned.length >= 3) {
      titles.set(code, cleaned);
    }
  }
  return titles;
}

function detectSemesterFromHeader(text: string): number {
  const sMatch = text.match(/(?:Semester|Sem)\s*[:\-]?\s*S?([1-8])\b/i);
  if (sMatch) return parseInt(sMatch[1], 10);
  const wordMatch = text.match(/Course Book Details For\s+S([1-8])\b/i);
  if (wordMatch) return parseInt(wordMatch[1], 10);
  const romanMap: Record<string, number> = {
    I: 1,
    II: 2,
    III: 3,
    IV: 4,
    V: 5,
    VI: 6,
    VII: 7,
    VIII: 8,
  };
  const rMatch = text.match(/(?:Semester|Sem)\s*[:\-]?\s*(VIII|VII|VI|IV|V|III|II|I)\b/i);
  if (rMatch) return romanMap[rMatch[1].toUpperCase()] || 1;
  return 1;
}

function detectAcademicYearFromHeader(text: string): string {
  const ayFull = text.match(/Academic\s*Year\s*[:\-]?\s*(20\d{2})\s*[-–]\s*(20\d{2})/i);
  if (ayFull) return `${ayFull[1]}-${ayFull[2]}`;
  const ayShort = text.match(/Academic\s*Year\s*[:\-]?\s*(20\d{2})\s*[-–]\s*(\d{2})\b/i);
  if (ayShort) return `${ayShort[1]}-20${ayShort[2]}`;
  return '';
}

function detectExamSessionFromHeader(text: string): string {
  const m = text.match(
    /(?:Exam(?:ination)?|Month\s*(?:&|and)?\s*Year|Result\s*Published|Held\s*in)\s*[:\-]?\s*((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+20\d{2})/i
  );
  if (m) return m[1].trim();
  const monthOnly = text.match(
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+20\d{2})\b/i
  );
  if (monthOnly) return monthOnly[1].trim();
  return 'Unknown Session';
}

function detectBatchFromCourseBookHeader(text: string, academicYear: string, semester: number): string {
  const explicitFull = text.match(/Batch\s*[:\-]?\s*(20\d{2})\s*[-–]\s*(20\d{2})/i);
  if (explicitFull) return `${explicitFull[1]}-${explicitFull[2]}`;
  const explicitShort = text.match(/Batch\s*[:\-]?\s*(20\d{2})\s*[-–]\s*(\d{2})\b/i);
  if (explicitShort) return `${explicitShort[1]}-20${explicitShort[2]}`;

  if (academicYear) {
    const startMatch = academicYear.match(/^(20\d{2})-/);
    if (startMatch) {
      const ayStart = parseInt(startMatch[1], 10);
      const yearsElapsed = Math.floor((Math.max(1, semester) - 1) / 2);
      const admYr = ayStart - yearsElapsed;
      return `${admYr}-${admYr + 4}`;
    }
  }
  return 'Unassigned';
}

export async function parsePdfFile(
  file: File,
  adminUser: { id: string; name: string },
  forceReingest: boolean = false
): Promise<ParseResult> {
  const arrayBuffer = await file.arrayBuffer();

  // Compute hash strictly from file bytes
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const fileHash = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');

  // Check duplicate: ONLY consider duplicate if matching hash exists AND parsed_records > 0 AND status is success/Ingested
  const existingFiles = dbService.getUploadedFiles();
  const duplicate = existingFiles.find(
    (f) => f.fileHash === fileHash && (f.recordsParsed || 0) > 0 && (f.status === 'success' || (f.status as string) === 'Ingested')
  );

  if (duplicate && !forceReingest) {
    const uploadDateStr = duplicate.uploadedAt
      ? new Date(duplicate.uploadedAt).toLocaleString()
      : 'a previous session';
    throw new Error(
      `Duplicate file: matches previously ingested "${duplicate.fileName}" uploaded on ${uploadDateStr}`
    );
  }

  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdfDoc = await loadingTask.promise;

  let fullText = '';
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const content = await page.getTextContent();
    const pageStrings = content.items
      .map((item: any) => ('str' in item ? item.str : ''))
      .join(' ');
    fullText += `\n--- PAGE ${i} ---\n` + pageStrings;
  }

  // Classify
  if (fullText.includes('Course Book Details For')) {
    return parseCourseBookText(file.name, fileHash, file.size, fullText, adminUser);
  } else if (fullText.includes('Semester Grade Card Report')) {
    return parseGradeCardText(file.name, fileHash, file.size, fullText, adminUser);
  } else if (fullText.includes('Exam Centre') || fullText.includes('Course Code (Grade)')) {
    return parseUniversityResultSheetText(file.name, fileHash, file.size, fullText, adminUser);
  } else {
    // Default fallback: parse as university result sheet
    return parseUniversityResultSheetText(file.name, fileHash, file.size, fullText, adminUser);
  }
}

// 1. Course Book Parser
function parseCourseBookText(
  fileName: string,
  fileHash: string,
  fileSize: number,
  text: string,
  adminUser: { id: string; name: string }
): ParseResult {
  const warnings: string[] = [];
  const teachersMap = new Map<string, Teacher>();
  const allocations: TeacherAllocation[] = [];
  const subjects: Subject[] = [];
  const seenSubjectCodes = new Set<string>();
  let recordCount = 0;

  const branchMatch = text.match(/Branch\s*[:\-]?\s*([A-Za-z\s&\.]+?)(?:Semester|Sem|Academic|$)/i);
  const rawBranchHeader = branchMatch ? branchMatch[1].trim() : text.slice(0, 600);
  const detectedBranch = detectBranchFromHeaderText(rawBranchHeader) || detectBranchFromHeaderText(fileName);
  const branchCode: StudentBranchCode = detectedBranch || 'UNASSIGNED';
  if (branchCode === 'UNASSIGNED') {
    warnings.push(`Could not detect branch from header in "${fileName}" — marked UNASSIGNED.`);
  }

  const semester = detectSemesterFromHeader(text);
  const academicYear = detectAcademicYearFromHeader(text) || 'Unassigned';
  const batchName = detectBatchFromCourseBookHeader(text, academicYear === 'Unassigned' ? '' : academicYear, semester);
  if (batchName === 'Unassigned') {
    warnings.push(`Could not detect batch/academic year from header in "${fileName}" — marked Unassigned.`);
  }

  const schemeYear =
    batchName !== 'Unassigned' && parseInt(batchName.slice(0, 4), 10) >= 2024
      ? '2024'
      : batchName !== 'Unassigned' && parseInt(batchName.slice(0, 4), 10) <= 2018
      ? '2015'
      : '2019';

  // Extract slots e.g. Slot A Course Code MAT101 Course Name LINEAR ALGEBRA...
  const slotBlocks = text.split(/Slot\s+[A-Z0-9]+/i);

  slotBlocks.forEach((block) => {
    const codeMatch = block.match(/Course Code\s*[:\-]?\s*([A-Z]{2,4}[0-9]{3})/i);
    if (!codeMatch) return;

    const courseCode = codeMatch[1].trim().toUpperCase();
    const nameMatch = block.match(
      /Course Name\s*[:\-]?\s*([A-Za-z0-9\s\-&,\/\(\)]+?)(?=Name of Faculty|Contact Number|Email|Name and Year|Main Faculty|QP Setter|Faculty|Slot|Page No|$)/i
    );
    const rawCourseName = nameMatch ? nameMatch[1].replace(/\s+/g, ' ').trim() : '';
    const cleanedTitle = cleanCourseNameNoise(rawCourseName, courseCode);
    const courseName =
      cleanedTitle && cleanedTitle.toUpperCase() !== courseCode
        ? cleanedTitle
        : KTU_STANDARD_SUBJECT_NAMES[courseCode] || courseCode;

    // Faculty with KTU-F ID OR fallback name without ID — strip header headings / QP Setter noise!
    const facultyWithIdMatch = block.match(/(?:QP\s*Setter\s*)?([A-Za-z\.\s]{3,}?)\s*\((KTU-F[0-9]+)\)/i);
    const facultyNoIdMatch = !facultyWithIdMatch
      ? block.match(/(?:QP\s*Setter|Name of Faculty)\s*[:\-]?\s*([A-Za-z\.\s]{3,}?)(?=\d{10}|[a-zA-Z0-9._-]+@|Course|Slot|Page No|$)/i)
      : null;

    const phoneMatch = block.match(/([0-9]{10})/);
    const emailMatch = block.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/);

    if (!seenSubjectCodes.has(courseCode)) {
      seenSubjectCodes.add(courseCode);
      subjects.push({
        id: `sub_${courseCode}`,
        code: courseCode,
        name: courseName,
        semester,
        credits: courseCode.includes('L') ? 1.0 : 4.0,
        scheme: schemeYear,
        isLab: courseCode.includes('L'),
        branchCode,
      });
    }

    if (facultyWithIdMatch || facultyNoIdMatch) {
      const rawFacultyName = (facultyWithIdMatch ? facultyWithIdMatch[1] : facultyNoIdMatch![1])
        .replace(/\s+/g, ' ')
        .trim();
      const facultyName = cleanCorruptedFacultyName(rawFacultyName);
      if (!facultyName) return;

      const ktuId = facultyWithIdMatch
        ? facultyWithIdMatch[2].trim().toUpperCase()
        : `NO-ID-${normalizePersonName(facultyName).replace(/\s+/g, '_').slice(0, 14).toUpperCase()}`;
      const phone = phoneMatch ? phoneMatch[1] : '';
      const email = emailMatch ? emailMatch[1] : '';

      const dedupeKey = facultyWithIdMatch
        ? ktuId
        : `NAME_${normalizePersonName(facultyName)}`;

      let teacher = teachersMap.get(dedupeKey);
      if (!teacher) {
        const teacherId = 't_' + (facultyWithIdMatch ? ktuId.replace(/[^a-zA-Z0-9]/g, '') : normalizePersonName(facultyName).replace(/\s+/g, '_'));
        teacher = {
          id: teacherId,
          ktuFacultyId: ktuId,
          name: facultyName,
          departmentCode: branchCode,
          contactNumber: phone,
          email,
        };
        teachersMap.set(dedupeKey, teacher);
      }

      allocations.push({
        id: 'alloc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        teacherId: teacher.id,
        subjectCode: courseCode,
        subjectName: courseName,
        branchCode,
        batchName,
        academicYear,
        semester,
        isMainFaculty: true,
        isQpSetter: true,
      });

      recordCount++;
    }
  });

  if (recordCount === 0 && subjects.length === 0) {
    throw new Error(`Parsing completed with 0 valid course/faculty records found in "${fileName}". Hash not registered.`);
  }

  const teachers = Array.from(teachersMap.values());
  const fileMeta: UploadedFile = {
    id: 'f_' + Date.now(),
    fileName,
    fileHash,
    fileType: 'course_book',
    sizeBytes: fileSize,
    recordsParsed: Math.max(recordCount, subjects.length),
    status: 'success',
    uploadedAt: new Date().toISOString(),
  };

  dbService.addIngestedData({
    subjects,
    teachers,
    allocations,
    file: fileMeta,
    adminUser,
  });

  return {
    fileType: 'course_book',
    recordsParsed: Math.max(recordCount, subjects.length),
    studentsAdded: 0,
    attemptsAdded: 0,
    teachersAdded: teachers.length,
    warnings,
    details: `${teachers.length} faculty · ${subjects.length} courses (${branchCode}, S${semester}, ${batchName})`,
  };
}

// 2. Semester Grade Card Parser (NEVER silently creates students — uses Match Review)
function parseGradeCardText(
  fileName: string,
  fileHash: string,
  fileSize: number,
  text: string,
  adminUser: { id: string; name: string }
): ParseResult {
  const warnings: string[] = [];
  const subjects: Subject[] = [];

  const branchMatch = text.match(/Branch\s*:\s*([A-Za-z\s&]+?)(?:Semester|Sem|$)/i);
  const branchCode: StudentBranchCode =
    detectBranchFromHeaderText(branchMatch ? branchMatch[1].trim() : '') || 'UNASSIGNED';

  const semester = detectSemesterFromHeader(text);
  const examSession = detectExamSessionFromHeader(text);
  const headerAy = detectAcademicYearFromHeader(text);

  const extractedTitles = extractSubjectTitlesFromText(text);

  // Student rows pattern: NIE22ME004-ANTO P B F F F F P B C 2.0 2.0 0.82 0.82 (supports LNIE, EEE/ECE, CC->CY, 1-4 digits)
  const studentRowRegex =
    /(L?NIE[0-9]{2}[A-Z]{2,3}[0-9]{1,4})-([A-Za-z\s\.\-']+?)\s+((?:(?:O|S|A\+|A|B\+|B|C\+|C|D|P|FE|F|AB|Absent|TBP\*)\s*)+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)/g;

  // Try to detect course codes from header; fallback to standard S1 codes if present in header
  const headerCourseMatches = Array.from(text.slice(0, 2500).matchAll(/\b([A-Z]{3}[0-9]{3})\b/g)).map((m) =>
    m[1].toUpperCase()
  );
  const uniqueHeaderCodes = Array.from(new Set(headerCourseMatches));
  const courseCodes =
    uniqueHeaderCodes.length >= 3
      ? uniqueHeaderCodes
      : ['MAT101', 'PHT110', 'EST110', 'EST100', 'EST120', 'HUN101', 'PHL120', 'ESL120'];

  const parsedStudents: Array<{
    registerNumber: string;
    studentName: string;
    branchCode: StudentBranchCode;
    batchName: string;
    semester: number;
    academicYear: string;
    examMonthYear: string;
    admissionType: 'regular' | 'lateral_entry';
    attempts: ResultAttempt[];
  }> = [];

  const seenCodes = new Set<string>();
  let match;
  let recordsCount = 0;

  while ((match = studentRowRegex.exec(text)) !== null) {
    const regNo = match[1].trim().toUpperCase();
    const studentName = match[2].replace(/\s+/g, ' ').trim();
    const rawGrades = match[3].trim().split(/\s+/);

    const detectedBatch = detectBatchFromRegNo(regNo) || 'Unassigned';
    const detectedBranch = detectBranchFromRegNo(regNo) || branchCode;
    const stuIdPlaceholder = 's_' + regNo;

    let ay = headerAy;
    if (!ay && detectedBatch !== 'Unassigned') {
      const admYr = parseInt(detectedBatch.slice(0, 4), 10);
      const yrOffset = Math.floor((Math.max(1, semester) - 1) / 2);
      ay = `${admYr + yrOffset}-${admYr + yrOffset + 1}`;
    }
    if (!ay) ay = 'Unassigned';

    const stuAttempts: ResultAttempt[] = [];
    rawGrades.forEach((g, idx) => {
      const code = courseCodes[idx] || `SUB${idx + 1}`;
      const isPass = g !== 'F' && g !== 'FE' && g !== 'AB' && g !== 'Absent';
      seenCodes.add(code);

      stuAttempts.push({
        id: 'att_' + Date.now() + '_' + recordsCount + '_' + idx + '_' + Math.random().toString(36).substring(2, 6),
        studentId: stuIdPlaceholder,
        registerNumber: regNo,
        subjectCode: code,
        semester,
        academicYear: ay,
        examMonthYear: examSession,
        attemptType: 'regular',
        grade: (g === 'AB' ? 'Absent' : g) as any,
        gradePoint: isPass ? 6 : 0,
        isPass,
        earnedCredits: isPass ? 3.0 : 0,
        timestamp: new Date().toISOString(),
      });
    });

    parsedStudents.push({
      registerNumber: regNo,
      studentName,
      branchCode: detectedBranch,
      batchName: detectedBatch,
      semester,
      academicYear: ay,
      examMonthYear: examSession,
      admissionType: regNo.startsWith('L') ? 'lateral_entry' : 'regular',
      attempts: stuAttempts,
    });

    recordsCount++;
  }

  if (recordsCount === 0) {
    throw new Error(`Parsing completed with 0 student records found in "${fileName}". Hash not registered.`);
  }

  seenCodes.forEach((code) => {
    const resolvedTitle = extractedTitles.get(code) || KTU_STANDARD_SUBJECT_NAMES[code] || code;
    subjects.push({
      id: `sub_${code}`,
      code,
      name: resolvedTitle,
      semester,
      credits: code.includes('L') ? 1.0 : 4.0,
      scheme: '2019',
      isLab: code.includes('L'),
      branchCode,
    });
  });

  const fileMeta: UploadedFile = {
    id: 'f_' + Date.now(),
    fileName,
    fileHash,
    fileType: 'semester_grade_card',
    sizeBytes: fileSize,
    recordsParsed: recordsCount,
    status: 'success',
    uploadedAt: new Date().toISOString(),
  };

  const matchOutcome = dbService.ingestPdfResultsWithMatching({
    sourceType: 'semester_grade_card',
    subjects,
    parsedStudents,
    file: fileMeta,
    adminUser,
  });

  if (matchOutcome.queuedForReview > 0) {
    warnings.push(
      `${matchOutcome.queuedForReview} student(s) could not be unambiguously matched to the Excel list and were queued in Data Verification → Match Review.`
    );
  }

  return {
    fileType: 'semester_grade_card',
    recordsParsed: recordsCount,
    studentsAdded: 0,
    attemptsAdded: matchOutcome.attemptsAdded,
    teachersAdded: 0,
    autoLinked: matchOutcome.autoLinked,
    matchedExisting: matchOutcome.matchedExisting,
    queuedForReview: matchOutcome.queuedForReview,
    warnings,
    details: `${matchOutcome.matchedExisting} existing, ${matchOutcome.autoLinked} auto-linked, ${matchOutcome.queuedForReview} in Match Review`,
  };
}

// 3. University Result Sheet Parser (NEVER silently creates students — uses Match Review)
function parseUniversityResultSheetText(
  fileName: string,
  fileHash: string,
  fileSize: number,
  text: string,
  adminUser: { id: string; name: string }
): ParseResult {
  const warnings: string[] = [];
  const headerSem = detectSemesterFromHeader(text);
  const examSession = detectExamSessionFromHeader(text);
  const headerAy = detectAcademicYearFromHeader(text);
  const headerBranch = detectBranchFromHeaderText(text.slice(0, 800)) || 'UNASSIGNED';
  const extractedTitles = extractSubjectTitlesFromText(text);

  const resultLineRegex = /(L?NIE[0-9]{2}[A-Z]{2,3}[0-9]{1,4})\s+([A-Z0-9,\s\(\)\*]+)/g;
  const byReg = new Map<
    string,
    {
      registerNumber: string;
      branchCode: StudentBranchCode;
      batchName: string;
      attempts: ResultAttempt[];
    }
  >();

  let match;
  let sittingCount = 0;

  while ((match = resultLineRegex.exec(text)) !== null) {
    const regNo = match[1].trim().toUpperCase();
    const gradesString = match[2].trim();

    const detectedBatch = detectBatchFromRegNo(regNo) || 'Unassigned';
    const branchCode: StudentBranchCode = detectBranchFromRegNo(regNo) || headerBranch;

    let ay = headerAy;
    if (!ay && detectedBatch !== 'Unassigned') {
      const admYr = parseInt(detectedBatch.slice(0, 4), 10);
      ay = `${admYr}-${admYr + 1}`;
    }
    if (!ay) ay = 'Unassigned';

    let entry = byReg.get(regNo);
    if (!entry) {
      entry = {
        registerNumber: regNo,
        branchCode,
        batchName: detectedBatch,
        attempts: [],
      };
      byReg.set(regNo, entry);
    }

    const gradeMatches = gradesString.matchAll(/([A-Z0-9]{5,7})\(([^)]+)\)/g);
    for (const gm of gradeMatches) {
      const courseCode = gm[1].trim().toUpperCase();
      const grade = gm[2].trim() as any;
      const isPass = grade !== 'F' && grade !== 'FE' && grade !== 'Absent' && grade !== 'TBP*';

      entry.attempts.push({
        id: 'att_' + Date.now() + '_' + sittingCount + '_' + Math.random().toString(36).substring(2, 6),
        studentId: 's_' + regNo,
        registerNumber: regNo,
        subjectCode: courseCode,
        semester: headerSem,
        academicYear: ay,
        examMonthYear: examSession,
        attemptType: 'supplementary',
        grade,
        gradePoint: isPass ? (grade === 'O' ? 10 : grade === 'A+' ? 9 : grade === 'A' ? 8.5 : grade === 'B+' ? 8 : grade === 'B' ? 7 : grade === 'C' ? 6 : 5) : 0,
        isPass,
        earnedCredits: isPass ? 4.0 : 0,
        timestamp: new Date().toISOString(),
      });
      sittingCount++;
    }
  }

  if (sittingCount === 0) {
    throw new Error(`Parsing completed with 0 result entries found in "${fileName}". Hash not registered.`);
  }

  const subjects: Subject[] = [];
  const seenCodes = new Set<string>();
  const parsedStudents = Array.from(byReg.values()).map((item) => {
    item.attempts.forEach((att) => {
      if (!seenCodes.has(att.subjectCode)) {
        seenCodes.add(att.subjectCode);
        const resolvedTitle =
          extractedTitles.get(att.subjectCode) ||
          KTU_STANDARD_SUBJECT_NAMES[att.subjectCode] ||
          att.subjectCode;
        subjects.push({
          id: `sub_${att.subjectCode}`,
          code: att.subjectCode,
          name: resolvedTitle,
          semester: att.semester,
          credits: att.subjectCode.includes('L') ? 1.0 : 4.0,
          scheme: '2019',
          isLab: att.subjectCode.includes('L'),
          branchCode: item.branchCode,
        });
      }
    });
    return {
      registerNumber: item.registerNumber,
      studentName: '',
      branchCode: item.branchCode,
      batchName: item.batchName,
      semester: headerSem,
      academicYear: headerAy || 'Unassigned',
      examMonthYear: examSession,
      admissionType: (item.registerNumber.startsWith('L') ? 'lateral_entry' : 'regular') as 'regular' | 'lateral_entry',
      attempts: item.attempts,
    };
  });

  const fileMeta: UploadedFile = {
    id: 'f_' + Date.now(),
    fileName,
    fileHash,
    fileType: 'university_result',
    sizeBytes: fileSize,
    recordsParsed: sittingCount,
    status: 'success',
    uploadedAt: new Date().toISOString(),
  };

  const matchOutcome = dbService.ingestPdfResultsWithMatching({
    sourceType: 'university_result',
    subjects,
    parsedStudents,
    file: fileMeta,
    adminUser,
  });

  if (matchOutcome.queuedForReview > 0) {
    warnings.push(
      `${matchOutcome.queuedForReview} unknown register number(s) were queued in Data Verification → Match Review instead of creating placeholder students.`
    );
  }

  return {
    fileType: 'university_result',
    recordsParsed: sittingCount,
    studentsAdded: 0,
    attemptsAdded: matchOutcome.attemptsAdded,
    teachersAdded: 0,
    autoLinked: matchOutcome.autoLinked,
    matchedExisting: matchOutcome.matchedExisting,
    queuedForReview: matchOutcome.queuedForReview,
    warnings,
    details: `${matchOutcome.matchedExisting} existing, ${matchOutcome.queuedForReview} in Match Review`,
  };
}
