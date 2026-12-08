/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  dbService,
  DiagnosticStudentSample,
  DiagnosticTeacherSample,
  LiveDiagnosticReport,
  CleanupPreviewData,
  isPlaceholderStudentName,
} from '../../services/db';
import { StorageStats } from '../../services/storageEngine';
import { formatSemesterLabel } from '../../services/semesterParser';
import {
  Download,
  Upload,
  HardDrive,
  Database,
  CheckCircle2,
  Trash2,
  GitMerge,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Send,
  ClipboardList,
  ArrowRight,
  Wand2,
  BookOpen,
  UserCheck,
  CalendarCheck,
  ShieldCheck,
  FileUp,
} from 'lucide-react';

interface DiagnosticCleanupPanelProps {
  onNotice?: (msg: string) => void;
  onOpenMatchReview?: () => void;
  onNavigateToIngestion?: (target?: { batchName?: string; branchCode?: string }) => void;
}

type PlaceholderAction = 'remove' | 'inactive' | 'review' | 'keep';

interface SessionCleanupReport {
  backupFiles: string[];
  studentsRemoved: number;
  studentsMerged: number;
  studentsMarkedInactive: number;
  studentsSentToReview: number;
  studentsStatusUpdated: number;
  studentsBranchFixed: number;
  teachersMerged: number;
  teachersRemoved: number;
  teachersCleaned: number;
  subjectsUpdated: number;
  affectedTemplates: number[];
  lastUpdatedAt: string | null;
}

const TEMPLATE_LABELS: Record<number, string> = {
  1: 'Template 1: Faculty Performance History',
  2: 'Template 2: Supplementary Status',
  3: 'Template 3: Program & Semester Wise',
  4: 'Template 4: Graduation Statistics',
  5: 'Template 5: Course & Faculty Performance',
};

export const DiagnosticCleanupPanel: React.FC<DiagnosticCleanupPanelProps> = ({
  onNotice,
  onOpenMatchReview,
  onNavigateToIngestion,
}) => {
  const [, setTick] = useState(0);
  const [diag, setDiag] = useState<LiveDiagnosticReport>(() => dbService.getLiveDiagnosticReport());
  const [cleanupPreview, setCleanupPreview] = useState<CleanupPreviewData>(() =>
    dbService.getCleanupPreview()
  );
  const [storageStats, setStorageStats] = useState<StorageStats>(() => dbService.getStorageStats());

  const [expandedGroup, setExpandedGroup] = useState<string | null>('pdfPlaceholders');
  const [placeholderActions, setPlaceholderActions] = useState<Record<string, PlaceholderAction>>({});

  // Batch checkboxes for Current Batches & Status Sync
  const [selectedCurrentBatches, setSelectedCurrentBatches] = useState<string[]>(() =>
    dbService.getCurrentBatches()
  );

  const [dupStudentKeeper, setDupStudentKeeper] = useState<Record<string, string>>({});
  const [dupTeacherKeeper, setDupTeacherKeeper] = useState<Record<string, string>>({});
  const [selectedUnusedTeachers, setSelectedUnusedTeachers] = useState<Set<string>>(new Set());
  const [expandedMissingAdmKey, setExpandedMissingAdmKey] = useState<string | null>(null);
  const [migratingIdb, setMigratingIdb] = useState(false);
  const [manualBackupFile, setManualBackupFile] = useState<string | null>(null);
  const [report, setReport] = useState<SessionCleanupReport>({
    backupFiles: [],
    studentsRemoved: 0,
    studentsMerged: 0,
    studentsMarkedInactive: 0,
    studentsSentToReview: 0,
    studentsStatusUpdated: 0,
    studentsBranchFixed: 0,
    teachersMerged: 0,
    teachersRemoved: 0,
    teachersCleaned: 0,
    subjectsUpdated: 0,
    affectedTemplates: [],
    lastUpdatedAt: null,
  });

  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const adminUser = {
    id: 'u_admin_1',
    name: 'Academic Cell Admin',
    role: 'admin' as const,
  };

  const refreshAll = () => {
    setDiag(dbService.getLiveDiagnosticReport());
    setCleanupPreview(dbService.getCleanupPreview());
    setStorageStats(dbService.getStorageStats());
    void dbService.getAsyncStorageStats().then(setStorageStats);
    setSelectedCurrentBatches(dbService.getCurrentBatches());
    setTick((t) => t + 1);
  };

  useEffect(() => {
    void dbService.getAsyncStorageStats().then(setStorageStats);
    return dbService.subscribe(refreshAll);
  }, []);

  // Default every "Student waiting for name" row to 'keep' (never auto-target students for deletion)
  useEffect(() => {
    setPlaceholderActions((prev) => {
      const next: Record<string, PlaceholderAction> = {};
      cleanupPreview.placeholderStudents.forEach((s) => {
        const existing = prev[s.id];
        if (s.attemptCount > 0 && (existing === 'remove' || existing === 'inactive')) {
          next[s.id] = 'keep';
        } else {
          next[s.id] = existing || 'keep';
        }
      });
      return next;
    });
  }, [cleanupPreview.placeholderStudents]);

  const teacherCleanupPreview = dbService.previewTeacherNameAndDeptCleanup();
  const subjectBackfillPreview = dbService.previewSubjectNameBackfill();
  const branchFixPreview = dbService.previewStudentBranchFixes();
  const pendingMatchProposals = dbService.getExistingPendingMatchProposals();
  const statusSyncPreview = dbService.previewStatusSyncFromCurrentBatches(selectedCurrentBatches);
  const unresolvedSupplementaryAttempts = dbService.getUnresolvedSupplementaryAttempts();
  const suppSummary = dbService.getSupplementaryResolutionSummary();
  const crossBatchEvidence = dbService.inspectCrossBatchMismatchEvidence();
  const lastSaveError = dbService.getLastSaveError();

  const allBatchCheckOptions = useMemo(() => {
    const known = new Set<string>(['2026-2030', '2025-2029', '2024-2028', '2023-2027', '2022-2026']);
    dbService.getBatches().forEach((b) => known.add(b.name));
    diag.studentsByBatch.forEach((b) => {
      if (b.batchName && b.batchName !== 'Unassigned') known.add(b.batchName);
    });
    selectedCurrentBatches.forEach((b) => known.add(b));
    return Array.from(known).sort((a, b) => b.localeCompare(a));
  }, [diag.studentsByBatch, selectedCurrentBatches]);

  const recordReportUpdate = (patch: {
    backupFile?: string;
    studentsRemoved?: number;
    studentsMerged?: number;
    studentsMarkedInactive?: number;
    studentsSentToReview?: number;
    studentsStatusUpdated?: number;
    studentsBranchFixed?: number;
    teachersMerged?: number;
    teachersRemoved?: number;
    teachersCleaned?: number;
    subjectsUpdated?: number;
    templates?: number[];
  }) => {
    setReport((prev) => {
      const nextTemplates = new Set(prev.affectedTemplates);
      (patch.templates || []).forEach((t) => nextTemplates.add(t));
      const nextBackups =
        patch.backupFile && !prev.backupFiles.includes(patch.backupFile)
          ? [...prev.backupFiles, patch.backupFile]
          : prev.backupFiles;
      return {
        backupFiles: nextBackups,
        studentsRemoved: prev.studentsRemoved + (patch.studentsRemoved || 0),
        studentsMerged: prev.studentsMerged + (patch.studentsMerged || 0),
        studentsMarkedInactive: prev.studentsMarkedInactive + (patch.studentsMarkedInactive || 0),
        studentsSentToReview: prev.studentsSentToReview + (patch.studentsSentToReview || 0),
        studentsStatusUpdated: prev.studentsStatusUpdated + (patch.studentsStatusUpdated || 0),
        studentsBranchFixed: prev.studentsBranchFixed + (patch.studentsBranchFixed || 0),
        teachersMerged: prev.teachersMerged + (patch.teachersMerged || 0),
        teachersRemoved: prev.teachersRemoved + (patch.teachersRemoved || 0),
        teachersCleaned: prev.teachersCleaned + (patch.teachersCleaned || 0),
        subjectsUpdated: prev.subjectsUpdated + (patch.subjectsUpdated || 0),
        affectedTemplates: Array.from(nextTemplates).sort((a, b) => a - b),
        lastUpdatedAt: new Date().toLocaleTimeString(),
      };
    });
  };

  const handleDownloadFullBackup = () => {
    const fileName = dbService.downloadBackupFile('ktu_full_backup');
    setManualBackupFile(fileName);
    recordReportUpdate({ backupFile: fileName });
    onNotice?.(`Downloaded full JSON backup: ${fileName}`);
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = dbService.restoreFromBackupJson(text, adminUser);
      if (!res.ok) {
        onNotice?.(res.error || 'Restore failed');
      } else {
        onNotice?.(
          `Restored backup: ${res.data?.students || 0} students, ${res.data?.teachers || 0} teachers, ${res.data?.attempts || 0} attempts — Affects Templates: 1, 2, 3, 4, 5`
        );
        refreshAll();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to read JSON backup file';
      onNotice?.(msg);
    }
    e.target.value = '';
  };

  const handleMigrateToIndexedDB = async () => {
    setMigratingIdb(true);
    const ok = await dbService.migrateToIndexedDB();
    setMigratingIdb(false);
    setStorageStats(await dbService.getAsyncStorageStats());
    if (ok) {
      onNotice?.('Successfully migrated database storage from localStorage to IndexedDB.');
    } else {
      onNotice?.('IndexedDB migration failed (browser may block IndexedDB in this context).');
    }
  };

  const setAllPlaceholderAction = (mode: 'zero_only' | 'review' | 'keep') => {
    const next: Record<string, PlaceholderAction> = {};
    cleanupPreview.placeholderStudents.forEach((s) => {
      if (mode === 'zero_only') {
        next[s.id] = s.attemptCount === 0 ? 'remove' : 'keep';
      } else {
        next[s.id] = mode;
      }
    });
    setPlaceholderActions(next);
  };

  const targetedPlaceholderChangeCount = cleanupPreview.placeholderStudents.filter((s) => {
    const act = placeholderActions[s.id] || 'keep';
    return act === 'remove' || act === 'inactive' || act === 'review';
  }).length;

  const handleExecuteStudentCleanup = () => {
    const ops = cleanupPreview.placeholderStudents.map((s) => {
      const rawAct = placeholderActions[s.id] || 'keep';
      // Guard: students with result records can never be removed or inactivated
      const safeAct: PlaceholderAction =
        s.attemptCount > 0 && (rawAct === 'remove' || rawAct === 'inactive') ? 'keep' : rawAct;
      return {
        studentId: s.id,
        action: safeAct,
      };
    });
    const res = dbService.executeStudentCleanup(ops, false, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Cleanup blocked');
      return;
    }
    const data = res.data;
    if (data) {
      recordReportUpdate({
        backupFile: data.backupFile,
        studentsRemoved: data.removed,
        studentsMarkedInactive: data.inactivated,
        studentsSentToReview: data.sentToReview,
        templates: [2, 3, 4, 5],
      });
      onNotice?.(
        `Applied waiting-list actions (${data.removed} 0-result removed, ${data.inactivated} inactive, ${data.sentToReview} sent to Review; backup: ${data.backupFile || 'downloaded'}) — Affects Templates: 2, 3, 4, 5`
      );
    }
    refreshAll();
  };

  const handleApplyTeacherCleanup = () => {
    const res = dbService.applyTeacherNameAndDeptCleanup(null, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Teacher cleanup failed');
      return;
    }
    if (res.data) {
      recordReportUpdate({
        backupFile: res.data.backupFile,
        teachersCleaned: res.data.updatedCount,
        templates: [1, 5],
      });
      onNotice?.(
        `Cleaned ${res.data.updatedCount} teacher name/department record(s) (backup: ${res.data.backupFile || 'downloaded'}) — Affects Templates: 1, 5`
      );
    }
    refreshAll();
  };

  const handleApplySubjectBackfill = () => {
    const res = dbService.applySubjectNameBackfill(null, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Subject backfill failed');
      return;
    }
    if (res.data) {
      recordReportUpdate({
        backupFile: res.data.backupFile,
        subjectsUpdated: res.data.updatedCount,
        templates: [1, 5],
      });
      onNotice?.(
        `Updated ${res.data.updatedCount} subject title(s) (backup: ${res.data.backupFile || 'downloaded'}) — Affects Templates: 1, 5`
      );
    }
    refreshAll();
  };

  const handleApplyStatusSync = () => {
    const res = dbService.applyStatusSyncFromCurrentBatches(adminUser, selectedCurrentBatches);
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to sync statuses');
      return;
    }
    if (res.data) {
      const total = res.data.updatedToActive + res.data.updatedToGraduated;
      recordReportUpdate({
        backupFile: res.data.backupFile,
        studentsStatusUpdated: total,
        templates: [2, 3, 4, 5],
      });
      onNotice?.(
        `Applied Current Batches status sync: ${res.data.updatedToActive} Active, ${res.data.updatedToGraduated} Graduated (backup: ${res.data.backupFile}) — Affects Templates: 2, 3, 4, 5`
      );
    }
    refreshAll();
  };

  const handleApplyBranchFixes = () => {
    const res = dbService.applyStudentBranchFixes(null, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to fix branches');
      return;
    }
    if (res.data) {
      recordReportUpdate({
        backupFile: res.data.backupFile,
        studentsBranchFixed: res.data.updatedCount,
        templates: [2, 3, 4, 5],
      });
      onNotice?.(
        `Fixed branch for ${res.data.updatedCount} student(s) including CC → CY (backup: ${res.data.backupFile || 'downloaded'}) — Affects Templates: 2, 3, 4, 5`
      );
    }
    refreshAll();
  };

  const getDefaultStudentKeeper = (students: DiagnosticStudentSample[]) => {
    return (
      students.find((s) => s.admissionNumber && !s.registerNumber.startsWith('PENDING-'))?.id ||
      students.find((s) => !s.registerNumber.startsWith('PENDING-'))?.id ||
      students.find((s) => Boolean(s.admissionNumber))?.id ||
      students[0]?.id
    );
  };

  const handleMergeStudentGroup = (groupKey: string, students: DiagnosticStudentSample[]) => {
    const keepId = dupStudentKeeper[groupKey] || getDefaultStudentKeeper(students);
    if (!keepId) return;
    const mergeIds = students.filter((s) => s.id !== keepId).map((s) => s.id);
    const res = dbService.mergeDuplicateStudents(keepId, mergeIds, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Student merge failed');
      return;
    }
    if (res.data) {
      recordReportUpdate({
        backupFile: res.data.backupFile,
        studentsMerged: res.data.mergedCount,
        templates: [2, 3, 4, 5],
      });
      onNotice?.(
        `Merged ${res.data.mergedCount} duplicate student(s) (backup: ${res.data.backupFile}) — Affects Templates: 2, 3, 4, 5`
      );
    }
    refreshAll();
  };

  const handleSendStudentGroupToReview = (groupKey: string, students: DiagnosticStudentSample[]) => {
    const defaultKeep =
      students.find((s) => Boolean(s.admissionNumber))?.id ||
      dupStudentKeeper[groupKey] ||
      students[0]?.id;
    const keepId = dupStudentKeeper[groupKey] || defaultKeep;
    if (!keepId) return;
    const reviewIds = students.filter((s) => s.id !== keepId).map((s) => s.id);
    const res = dbService.sendDuplicateGroupToReview(keepId, reviewIds, adminUser);
    if (!res.ok) {
      onNotice?.(res.error || 'Failed to send duplicate group to Match Review');
      return;
    }
    if (res.data) {
      recordReportUpdate({
        backupFile: res.data.backupFile,
        studentsSentToReview: res.data.sentToReview,
        templates: [2, 3, 4, 5],
      });
      onNotice?.(
        `Sent ${res.data.sentToReview} duplicate student record(s) to Match Review (backup: ${res.data.backupFile}) — Affects Templates: 2, 3, 4, 5`
      );
    }
    refreshAll();
  };

  const handleMergeSingleTeacherGroup = (
    normalizedName: string,
    teachers: DiagnosticTeacherSample[]
  ) => {
    const defaultKeep =
      teachers.find((t) => t.ktuFacultyId && !t.ktuFacultyId.startsWith('NO-ID'))?.id ||
      teachers[0]?.id;
    const keepTeacherId = dupTeacherKeeper[normalizedName] || defaultKeep;
    if (!keepTeacherId) return;
    const mergeTeacherIds = teachers.filter((t) => t.id !== keepTeacherId).map((t) => t.id);

    const res = dbService.executeTeacherCleanup(
      { mergeGroups: [{ keepTeacherId, mergeTeacherIds }] },
      adminUser
    );
    if (!res.ok) {
      onNotice?.(res.error || 'Teacher merge failed');
      return;
    }
    if (res.data) {
      recordReportUpdate({
        backupFile: res.data.backupFile,
        teachersMerged: res.data.mergedTeachersRemoved,
        templates: [1, 5],
      });
      onNotice?.(
        `Merged ${res.data.mergedTeachersRemoved} duplicate teacher record(s) (backup: ${res.data.backupFile}) — Affects Templates: 1, 5`
      );
    }
    refreshAll();
  };

  const handleRemoveSelectedUnusedTeachers = () => {
    if (selectedUnusedTeachers.size === 0) return;
    const res = dbService.executeTeacherCleanup(
      { removeTeacherIds: Array.from(selectedUnusedTeachers) },
      adminUser
    );
    if (!res.ok) {
      onNotice?.(res.error || 'Unused teacher removal failed');
      return;
    }
    setSelectedUnusedTeachers(new Set());
    if (res.data) {
      recordReportUpdate({
        backupFile: res.data.backupFile,
        teachersRemoved: res.data.unusedRemoved,
        templates: [1, 5],
      });
      onNotice?.(
        `Removed ${res.data.unusedRemoved} unused teacher(s) (backup: ${res.data.backupFile}) — Affects Templates: 1, 5`
      );
    }
    refreshAll();
  };

  const renderStudentSampleTable = (samples: DiagnosticStudentSample[], emptyMsg: string) => {
    if (samples.length === 0) {
      return <p className="text-xs text-slate-400 py-2">{emptyMsg}</p>;
    }
    return (
      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
        <table className="w-full text-[11px] text-left">
          <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="py-1.5 px-3">Register No</th>
              <th className="py-1.5 px-3">Admission No</th>
              <th className="py-1.5 px-3">Name</th>
              <th className="py-1.5 px-3">Branch</th>
              <th className="py-1.5 px-3">Batch</th>
              <th className="py-1.5 px-3">Status</th>
              <th className="py-1.5 px-3 text-center">Results</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
            {samples.map((s) => (
              <tr key={s.id}>
                <td className="py-1.5 px-3 font-semibold">{s.registerNumber}</td>
                <td className="py-1.5 px-3">{s.admissionNumber || '—'}</td>
                <td className="py-1.5 px-3 font-sans">{s.name}</td>
                <td className="py-1.5 px-3">{s.branchCode}</td>
                <td className="py-1.5 px-3">{s.batchName}</td>
                <td className="py-1.5 px-3">{s.status}</td>
                <td className="py-1.5 px-3 text-center">{s.attemptCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderTeacherSampleTable = (samples: DiagnosticTeacherSample[], emptyMsg: string) => {
    if (samples.length === 0) {
      return <p className="text-xs text-slate-400 py-2">{emptyMsg}</p>;
    }
    return (
      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
        <table className="w-full text-[11px] text-left">
          <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="py-1.5 px-3">KTU ID</th>
              <th className="py-1.5 px-3">Name</th>
              <th className="py-1.5 px-3">Dept</th>
              <th className="py-1.5 px-3 text-center">Courses</th>
              <th className="py-1.5 px-3">Issue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
            {samples.map((t) => (
              <tr key={t.id}>
                <td className="py-1.5 px-3 font-semibold">{t.ktuFacultyId}</td>
                <td className="py-1.5 px-3 font-sans">{t.name}</td>
                <td className="py-1.5 px-3">{t.departmentCode}</td>
                <td className="py-1.5 px-3 text-center">{t.allocationCount}</td>
                <td className="py-1.5 px-3 font-sans text-amber-700 dark:text-amber-300">{t.issue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const dupStudentSampleRows: DiagnosticStudentSample[] = diag.duplicateStudentGroups
    .flatMap((g) => g.students)
    .slice(0, 10);

  const dupTeacherSampleRows: DiagnosticTeacherSample[] = diag.teacherIssues.duplicateGroups
    .flatMap((g) => g.teachers)
    .slice(0, 10);

  const sampleGroups = [
    {
      key: 'excelList',
      label: `Excel List Students (${diag.studentsByOrigin.excelList.count})`,
      type: 'student' as const,
      samples: diag.studentsByOrigin.excelList.samples,
    },
    {
      key: 'pendingExcel',
      label: `PENDING-* Excel Awaiting PDF Reg No (${diag.studentsByOrigin.pendingExcel.count})`,
      type: 'student' as const,
      samples: diag.studentsByOrigin.pendingExcel.samples,
    },
    {
      key: 'pdfPlaceholders',
      label: `Students waiting for names (${diag.studentsByOrigin.pdfPlaceholders.count})`,
      type: 'student' as const,
      samples: diag.studentsByOrigin.pdfPlaceholders.samples,
    },
    {
      key: 'duplicateStudents',
      label: `PENDING-* & Duplicate Student Groups (${diag.duplicateStudentGroups.length} groups)`,
      type: 'student' as const,
      samples: dupStudentSampleRows,
    },
    {
      key: 'otherPdf',
      label: `Named PDF Students (${diag.studentsByOrigin.otherPdf.count})`,
      type: 'student' as const,
      samples: diag.studentsByOrigin.otherPdf.samples,
    },
    {
      key: 'zeroResults',
      label: `Students With 0 Results (${diag.studentsWithZeroResults.count})`,
      type: 'student' as const,
      samples: diag.studentsWithZeroResults.samples,
    },
    {
      key: 'unassigned',
      label: `Unassigned Branch or Batch (${diag.studentsUnassigned.count})`,
      type: 'student' as const,
      samples: diag.studentsUnassigned.samples,
    },
    {
      key: 'duplicateTeachers',
      label: `Duplicate Faculty Groups (${diag.teacherIssues.duplicateGroups.length} groups)`,
      type: 'teacher' as const,
      samples: dupTeacherSampleRows,
    },
    {
      key: 'unusedTeachers',
      label: `Teachers With 0 Courses (${diag.teacherIssues.unusedTeachers.count})`,
      type: 'teacher' as const,
      samples: diag.teacherIssues.unusedTeachers.samples,
    },
    {
      key: 'missingKtuId',
      label: `Teachers Missing KTU ID (${diag.teacherIssues.missingKtuId.count})`,
      type: 'teacher' as const,
      samples: diag.teacherIssues.missingKtuId.samples,
    },
    {
      key: 'wrongDepartment',
      label: `Teachers With Department Mismatch (${diag.teacherIssues.wrongDepartment.count})`,
      type: 'teacher' as const,
      samples: diag.teacherIssues.wrongDepartment.samples,
    },
  ];

  const hasAnySessionActivity =
    report.backupFiles.length > 0 ||
    report.studentsRemoved > 0 ||
    report.studentsMerged > 0 ||
    report.studentsMarkedInactive > 0 ||
    report.studentsSentToReview > 0 ||
    report.studentsStatusUpdated > 0 ||
    report.studentsBranchFixed > 0 ||
    report.teachersMerged > 0 ||
    report.teachersRemoved > 0 ||
    report.teachersCleaned > 0 ||
    report.subjectsUpdated > 0;

  return (
    <div className="space-y-5">
      {/* Guided Workflow Bar */}
      <div className="p-3 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 font-semibold text-indigo-900 dark:text-indigo-200">
          <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800">
            1. Backup First (.json)
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-indigo-400" />
          <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800">
            2. Review Diagnostics
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-indigo-400" />
          <span className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800">
            3. Confirm Each Fix Below
          </span>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="w-3.5 h-3.5" />
          Students with exam results can never be deleted.
        </span>
      </div>

      {/* STEP 1: Backup & Storage Meter */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-4 h-4 text-indigo-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Step 1: Full Database Backup &amp; Storage ({storageStats.backend})
              </h2>
              <p className="text-xs text-slate-500">
                Using {storageStats.usedFormatted} of {storageStats.quotaFormatted} ({storageStats.percentUsed}%).
                {manualBackupFile ? (
                  <span className="ml-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                    Backup downloaded: {manualBackupFile}
                  </span>
                ) : (
                  <span className="ml-1.5">Download a full backup first; every cleanup step also auto-downloads a JSON snapshot.</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadFullBackup}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download full backup (.json)
            </button>

            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleRestoreFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded-lg cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Restore from backup
            </button>

            {storageStats.backend === 'localStorage' && (
              <button
                type="button"
                disabled={migratingIdb}
                onClick={handleMigrateToIndexedDB}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-200 border border-amber-300 dark:border-amber-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Database className="w-3.5 h-3.5" />
                {migratingIdb ? 'Migrating...' : 'Migrate to IndexedDB'}
              </button>
            )}
          </div>
        </div>

        <div className="w-full bg-slate-200 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
          <div
            className={`h-2 rounded-full transition-all ${
              storageStats.nearLimit
                ? 'bg-rose-600'
                : storageStats.percentUsed > 45
                ? 'bg-amber-500'
                : 'bg-emerald-600'
            }`}
            style={{ width: `${Math.min(100, Math.max(2, storageStats.percentUsed))}%` }}
          />
        </div>

        {lastSaveError && (
          <div className="p-2.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-xs text-rose-800 dark:text-rose-200">
            <strong>Save warning:</strong> {lastSaveError}
          </div>
        )}
      </div>

      {/* Pending Excel <-> PDF Link Callout */}
      {pendingMatchProposals.length > 0 && onOpenMatchReview && (
        <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <p className="font-bold text-amber-900 dark:text-amber-200">
              {pendingMatchProposals.length} PENDING-* Excel student(s) ready for Excel ↔ PDF Matching
            </p>
            <p className="text-amber-800 dark:text-amber-300">
              {pendingMatchProposals.filter((p) => p.status === 'suggested').length} suggested link(s) by admission number / prefix / fuzzy name,{' '}
              {pendingMatchProposals.filter((p) => p.status === 'manual_review').length} flagged for manual review.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenMatchReview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
          >
            Open Match Review ({pendingMatchProposals.length})
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* CLEANUP 1: Teacher Names & Departments (Before / After Preview) */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <UserCheck className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Fix 1 · Clean Corrupted Teacher Names &amp; Departments ({teacherCleanupPreview.length} found)
              </h2>
              <p className="text-xs text-slate-500">
                Strips Course Book header text up to &quot;QP Setter&quot;, keeps KTU Faculty IDs intact, and sets department from Course Book branch instead of defaulting to CS.
              </p>
            </div>
          </div>

          {teacherCleanupPreview.length > 0 && (
            <button
              type="button"
              onClick={handleApplyTeacherCleanup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Confirm &amp; Clean Teacher Names ({teacherCleanupPreview.length})
            </button>
          )}
        </div>

        {teacherCleanupPreview.length === 0 ? (
          <div className="py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>All teacher names and departments are clean.</span>
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="py-2 px-3">KTU ID</th>
                  <th className="py-2 px-3">Before Name</th>
                  <th className="py-2 px-3">After Name (Cleaned)</th>
                  <th className="py-2 px-3 text-center">Dept (Before → After)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {teacherCleanupPreview.map((item) => (
                  <tr key={item.teacherId}>
                    <td className="py-1.5 px-3 font-mono font-semibold whitespace-nowrap">{item.ktuFacultyId}</td>
                    <td className="py-1.5 px-3 text-rose-700 dark:text-rose-300 max-w-xs truncate" title={item.oldName}>
                      {item.oldName}
                    </td>
                    <td className="py-1.5 px-3 font-bold text-emerald-700 dark:text-emerald-300">
                      {item.newName}
                    </td>
                    <td className="py-1.5 px-3 text-center font-mono">
                      {item.deptChanged ? (
                        <span>
                          <span className="text-rose-600">{item.oldDept}</span> →{' '}
                          <span className="font-bold text-emerald-600">{item.newDept}</span>
                        </span>
                      ) : (
                        item.newDept
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* CLEANUP 2: Subject Name Backfill */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <BookOpen className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Fix 2 · Fill Real Subject Names ({subjectBackfillPreview.length} found)
              </h2>
              <p className="text-xs text-slate-500">
                Replaces subjects whose name is just their code (e.g. &quot;MAT101&quot;) using Course Book allocations, matching subject records, and KTU syllabus titles for Templates 1 &amp; 5.
              </p>
            </div>
          </div>

          {subjectBackfillPreview.length > 0 && (
            <button
              type="button"
              onClick={handleApplySubjectBackfill}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Confirm &amp; Fill Subject Names ({subjectBackfillPreview.length})
            </button>
          )}
        </div>

        {subjectBackfillPreview.length === 0 ? (
          <div className="py-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>All resolvable subjects already have real course names.</span>
          </div>
        ) : (
          <div className="max-h-60 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="py-2 px-3">Code</th>
                  <th className="py-2 px-3">Sem · Branch</th>
                  <th className="py-2 px-3">Current</th>
                  <th className="py-2 px-3">Proposed Course Name</th>
                  <th className="py-2 px-3">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {subjectBackfillPreview.map((item) => (
                  <tr key={item.subjectId}>
                    <td className="py-1.5 px-3 font-mono font-bold">{item.code}</td>
                    <td className="py-1.5 px-3 font-mono">{formatSemesterLabel(item.semester)} · {item.branchCode}</td>
                    <td className="py-1.5 px-3 font-mono text-rose-600">{item.currentName}</td>
                    <td className="py-1.5 px-3 font-semibold text-emerald-700 dark:text-emerald-300">
                      {item.proposedName}
                    </td>
                    <td className="py-1.5 px-3 text-slate-500">{item.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* CLEANUP 3: Current Batches & Student Status Sync */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2">
            <CalendarCheck className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Fix 3 · Current Batches &amp; Apply Student Status
              </h2>
              <p className="text-xs text-slate-500">
                Tick currently studying batches (default: <strong>2023-2027, 2024-2028, 2025-2029, 2026-2030</strong>). PDF-only students in <strong>2022-2026</strong> and older batches become <strong>Graduated</strong>, while <strong>.xlsx-uploaded students (2020–2026)</strong> stay <strong>Active</strong> (keeping their true batch for Templates 2, 3 and 4). Manually Inactive students remain Inactive.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleApplyStatusSync}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Apply status from Current Batches
            {statusSyncPreview.toActiveCount + statusSyncPreview.toGraduatedCount > 0
              ? ` (${statusSyncPreview.toActiveCount + statusSyncPreview.toGraduatedCount} changes)`
              : ''}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allBatchCheckOptions.map((batchName) => {
            const checked = selectedCurrentBatches.includes(batchName);
            return (
              <label
                key={batchName}
                className={`px-3 py-1.5 rounded-lg border text-xs font-mono flex items-center gap-2 cursor-pointer transition-colors ${
                  checked
                    ? 'border-emerald-500 bg-emerald-50/70 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200 font-bold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    setSelectedCurrentBatches((prev) =>
                      e.target.checked
                        ? Array.from(new Set([...prev, batchName]))
                        : prev.filter((x) => x !== batchName)
                    );
                  }}
                />
                <span>{batchName}</span>
              </label>
            );
          })}
          <button
            type="button"
            onClick={() =>
              setSelectedCurrentBatches(['2023-2027', '2024-2028', '2025-2029', '2026-2030'])
            }
            className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline ml-1 cursor-pointer"
          >
            Use default (2023-2027 to 2026-2030)
          </button>
        </div>

        <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-4">
          <span>
            Will set <strong>{statusSyncPreview.toActiveCount}</strong> to Active
          </span>
          <span>
            Will set <strong>{statusSyncPreview.toGraduatedCount}</strong> to Graduated
          </span>
          <span>
            Unchanged manual Inactive: <strong>{statusSyncPreview.unchangedInactiveCount}</strong>
          </span>
        </div>
      </div>

      {/* CLEANUP 4: Branch Code CC -> CY & Reg No Branch Fixes */}
      {branchFixPreview.length > 0 && (
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <Wand2 className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Fix 4 · Fix Branch from Register Number (including CC → CY Cyber Security) ({branchFixPreview.length} found)
                </h2>
                <p className="text-xs text-slate-500">
                  Re-detects branch from register number prefixes so CC codes (e.g. NIE23CC001) move into CY (Cyber Security).
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleApplyBranchFixes}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Confirm &amp; Fix Branches ({branchFixPreview.length})
            </button>
          </div>

          <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="py-1.5 px-3">Register No</th>
                  <th className="py-1.5 px-3">Student Name</th>
                  <th className="py-1.5 px-3 text-center">Current</th>
                  <th className="py-1.5 px-3 text-center">Detected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchFixPreview.map((item) => (
                  <tr key={item.studentId}>
                    <td className="py-1.5 px-3 font-mono font-semibold">{item.registerNumber}</td>
                    <td className="py-1.5 px-3">{item.name}</td>
                    <td className="py-1.5 px-3 text-center text-rose-600 font-semibold">{item.oldBranch}</td>
                    <td className="py-1.5 px-3 text-center text-emerald-600 font-bold">{item.newBranch}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STEP 2: Read-Only Live Diagnostic */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Live Database Diagnostic (Read-Only)
            </h2>
            <p className="text-xs text-slate-500">
              {diag.totalStudents} students · {diag.totalTeachers} teachers · {diag.totalSubjects} subjects · {diag.totalAttempts} result attempts · {diag.pendingPdfReviews} in Match Review
            </p>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Re-run Live Diagnostic
          </button>
        </div>

        {/* Summary KPI Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Excel List</p>
            <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400">
              {diag.studentsByOrigin.excelList.count}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">PENDING-* Excel</p>
            <p className="text-lg font-bold text-amber-700 dark:text-amber-400">
              {diag.studentsByOrigin.pendingExcel.count}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Waiting for Names</p>
            <p className="text-lg font-bold text-indigo-700 dark:text-indigo-400">
              {diag.studentsByOrigin.pdfPlaceholders.count}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Dup / PENDING Grps</p>
            <p className="text-lg font-bold text-amber-700 dark:text-amber-400">
              {diag.duplicateStudentGroups.length}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Unassigned Branch/Batch</p>
            <p className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {diag.studentsUnassigned.count}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">0 Results</p>
            <p className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {diag.studentsWithZeroResults.count}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Teacher Issues</p>
            <p className="text-lg font-bold text-indigo-700 dark:text-indigo-400">
              {teacherCleanupPreview.length + diag.teacherIssues.duplicateGroups.length + diag.teacherIssues.unusedTeachers.count}
            </p>
          </div>
        </div>

        {/* Batch Breakdown */}
        {diag.studentsByBatch.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-3">Batch</th>
                  <th className="py-2 px-3 text-center">Cycle</th>
                  <th className="py-2 px-3 text-center">Total</th>
                  <th className="py-2 px-3 text-center">Active</th>
                  <th className="py-2 px-3 text-center">Graduated</th>
                  <th className="py-2 px-3 text-center">Inactive</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {diag.studentsByBatch.map((b) => (
                  <tr key={b.batchName}>
                    <td className="py-1.5 px-3 font-semibold">{b.batchName}</td>
                    <td className="py-1.5 px-3 text-center font-sans">
                      {b.isCurrentBatch ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          Current
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                          Older / Graduated
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-3 text-center">{b.total}</td>
                    <td className="py-1.5 px-3 text-center text-emerald-600">{b.active}</td>
                    <td className="py-1.5 px-3 text-center text-slate-500">{b.graduated}</td>
                    <td className="py-1.5 px-3 text-center text-rose-600">{b.inactive}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Students Waiting for Names — Grouped by Batch & Branch */}
        {diag.waitingByBatchBranch.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Students waiting for names — by Batch &amp; Branch ({diag.studentsByOrigin.pdfPlaceholders.count} total)
              </p>
              <span className="text-[11px] text-slate-500">
                Upload that batch&apos;s student list Excel to fill their real names and admission numbers.
              </span>
            </div>
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-1.5 px-3">Batch</th>
                    <th className="py-1.5 px-3">Branch</th>
                    <th className="py-1.5 px-3 text-center">Students</th>
                    <th className="py-1.5 px-3 text-center">With Results</th>
                    <th className="py-1.5 px-3">Sample Register Nos</th>
                    <th className="py-1.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {diag.waitingByBatchBranch.map((grp) => (
                    <tr key={grp.key}>
                      <td className="py-1.5 px-3 font-mono font-semibold">{grp.batchName}</td>
                      <td className="py-1.5 px-3 font-mono font-bold">{grp.branchCode}</td>
                      <td className="py-1.5 px-3 text-center font-mono font-bold">{grp.count}</td>
                      <td className="py-1.5 px-3 text-center font-mono text-amber-700 dark:text-amber-300">
                        {grp.withResultsCount}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-slate-500">
                        {grp.samples.slice(0, 4).map((s) => s.registerNumber).join(', ')}
                        {grp.count > 4 ? ` +${grp.count - 4} more` : ''}
                      </td>
                      <td className="py-1.5 px-3 text-right">
                        {onNavigateToIngestion && (
                          <button
                            type="button"
                            onClick={() =>
                              onNavigateToIngestion({ batchName: grp.batchName, branchCode: grp.branchCode })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded cursor-pointer"
                          >
                            <FileUp className="w-3 h-3" />
                            Upload student list for this batch
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Real-Name Students Without Optional Admission Numbers — Grouped by Batch & Branch */}
        {diag.missingAdmRealNameByBatchBranch.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Real-Name Students Without Admission Number (Optional) — by Batch &amp; Branch
              </p>
              <span className="text-[11px] text-slate-500">
                Informational only — Register Number is the primary key, so leaving Admission Number blank will not affect matching or reports.
              </span>
            </div>
            <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-1.5 px-3">Batch</th>
                    <th className="py-1.5 px-3">Branch</th>
                    <th className="py-1.5 px-3 text-center">Count</th>
                    <th className="py-1.5 px-3">Sample Students</th>
                    <th className="py-1.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {diag.missingAdmRealNameByBatchBranch.map((grp) => {
                    const isExpanded = expandedMissingAdmKey === grp.key;
                    const fullList = isExpanded
                      ? dbService
                          .getStudents()
                          .filter(
                            (s) =>
                              (s.batchName || 'Unassigned') === grp.batchName &&
                              (s.branchCode || 'UNASSIGNED') === grp.branchCode &&
                              !isPlaceholderStudentName(s.name) &&
                              (!s.admissionNumber || s.admissionNumber.trim() === '')
                          )
                          .sort((a, b) => a.registerNumber.localeCompare(b.registerNumber))
                      : [];
                    return (
                      <React.Fragment key={grp.key}>
                        <tr>
                          <td className="py-1.5 px-3 font-mono font-semibold">{grp.batchName}</td>
                          <td className="py-1.5 px-3 font-mono font-bold">{grp.branchCode}</td>
                          <td className="py-1.5 px-3 text-center font-mono font-bold">{grp.count}</td>
                          <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">
                            {grp.samples.slice(0, 3).map((s) => `${s.name} (${s.registerNumber})`).join(', ')}
                            {grp.count > 3 ? ` +${grp.count - 3} more` : ''}
                          </td>
                          <td className="py-1.5 px-3 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedMissingAdmKey(isExpanded ? null : grp.key)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded cursor-pointer"
                            >
                              {isExpanded ? 'Hide list' : `Show all (${grp.count})`}
                            </button>
                            {onNavigateToIngestion && (
                              <button
                                type="button"
                                onClick={() =>
                                  onNavigateToIngestion({ batchName: grp.batchName, branchCode: grp.branchCode })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded cursor-pointer"
                              >
                                <FileUp className="w-3 h-3" />
                                Upload student list for this batch
                              </button>
                            )}
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan={5} className="bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2">
                              <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-[11px]">
                                {fullList.map((stu) => (
                                  <div
                                    key={stu.id}
                                    className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                                  >
                                    <span className="font-medium truncate">{stu.name}</span>
                                    <span className="font-mono text-slate-500 shrink-0">
                                      {stu.registerNumber}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Zero-Result Students Provenance (Grouped by Batch, Branch & Uploaded File) */}
        {diag.zeroResultGroups.length > 0 && (
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Zero-Result Students Provenance ({diag.studentsWithZeroResults.count} students across {diag.zeroResultGroups.length} file group(s))
              </p>
              <p className="text-[11px] text-slate-500">
                Shows which uploaded file introduced students who currently have 0 exam results (often because their PDF grade cards are not uploaded yet or need Match Review linking).
              </p>
            </div>
            <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-1.5 px-2.5">Batch</th>
                    <th className="py-1.5 px-2.5">Branch</th>
                    <th className="py-1.5 px-2.5">Created By File</th>
                    <th className="py-1.5 px-2.5 text-center">Count</th>
                    <th className="py-1.5 px-2.5">Sample Reg / Adm Nos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {diag.zeroResultGroups.map((grp) => (
                    <tr key={grp.key}>
                      <td className="py-1.5 px-2.5 font-mono font-semibold">{grp.batchName}</td>
                      <td className="py-1.5 px-2.5 font-mono font-bold">{grp.branchCode}</td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-600 dark:text-slate-300">{grp.createdByFileName}</td>
                      <td className="py-1.5 px-2.5 text-center font-mono font-bold">{grp.count}</td>
                      <td className="py-1.5 px-2.5 font-mono text-slate-500">
                        {grp.samples.slice(0, 4).map((s) => `${s.registerNumber}${s.admissionNumber ? ` (${s.admissionNumber})` : ''}`).join(', ')}
                        {grp.count > 4 ? ` +${grp.count - 4} more` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Courses with No Teacher */}
        {diag.teacherIssues.coursesWithNoTeacher.count > 0 && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs space-y-1.5">
            <p className="font-semibold text-amber-800 dark:text-amber-200">
              Courses With No Teacher Assigned ({diag.teacherIssues.coursesWithNoTeacher.count}) — Assign via Subjects Table → Faculty dropdown
            </p>
            <div className="max-h-56 overflow-y-auto flex flex-wrap gap-1.5 font-mono text-[11px]">
              {diag.teacherIssues.coursesWithNoTeacher.samples.map((c) => (
                <span
                  key={c.id}
                  className="px-2 py-0.5 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-700 rounded"
                >
                  {c.batchName ? `${c.batchName} · ` : ''}{c.code} ({c.branchCode} {formatSemesterLabel(c.semester)})
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Supplementary Semester Resolution Breakdown, Rule (d) Review & Unknown Table */}
        {(suppSummary.totalSupplementary > 0 || unresolvedSupplementaryAttempts.length > 0) && (
          <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs space-y-3">
            <div>
              <p className="font-semibold text-amber-800 dark:text-amber-200">
                Supplementary Semester Resolution ({suppSummary.totalSupplementary} supplementary attempts · {suppSummary.unknownCount} Unknown)
              </p>
              <div className="mt-1.5 grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono">
                <div className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800">
                  <span className="text-slate-500 block font-sans">a) Student regular</span>
                  <strong>{suppSummary.bySource.regular_attempt}</strong>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800">
                  <span className="text-slate-500 block font-sans">b) Batch mode</span>
                  <strong>{suppSummary.bySource.batch_mode}</strong>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800">
                  <span className="text-slate-500 block font-sans">c) Course Book</span>
                  <strong>{suppSummary.bySource.course_book}</strong>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800">
                  <span className="text-indigo-700 dark:text-indigo-300 block font-sans">d) KTU code pattern</span>
                  <strong>{suppSummary.bySource.ktu_code_pattern}</strong>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800">
                  <span className="text-rose-700 dark:text-rose-300 block font-sans">Unresolved (Unknown)</span>
                  <strong>{suppSummary.unknownCount}</strong>
                </div>
              </div>
            </div>

            {suppSummary.ruleDItems.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-indigo-800 dark:text-indigo-200">
                  Resolved by Rule (d) KTU 2019 Code Pattern — For Review ({suppSummary.ruleDItems.length})
                </p>
                <div className="max-h-52 overflow-y-auto border border-indigo-200 dark:border-indigo-800 rounded bg-white dark:bg-slate-900">
                  <table className="w-full text-[11px]">
                    <thead className="bg-indigo-50 dark:bg-indigo-950 text-left text-slate-700 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="px-2.5 py-1.5">Reg No</th>
                        <th className="px-2.5 py-1.5">Student Name</th>
                        <th className="px-2.5 py-1.5">Batch</th>
                        <th className="px-2.5 py-1.5">Branch</th>
                        <th className="px-2.5 py-1.5">Course</th>
                        <th className="px-2.5 py-1.5">Resolved Sem</th>
                        <th className="px-2.5 py-1.5">Exam Session</th>
                        <th className="px-2.5 py-1.5">Grade</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {suppSummary.ruleDItems.map((item) => (
                        <tr key={item.attemptId}>
                          <td className="px-2.5 py-1.5 font-mono">{item.registerNumber}</td>
                          <td className="px-2.5 py-1.5">{item.studentName}</td>
                          <td className="px-2.5 py-1.5 font-mono">{item.batchName}</td>
                          <td className="px-2.5 py-1.5 font-mono">{item.branchCode}</td>
                          <td className="px-2.5 py-1.5 font-mono font-semibold">{item.subjectCode}</td>
                          <td className="px-2.5 py-1.5 font-mono font-bold text-indigo-700 dark:text-indigo-300">
                            {formatSemesterLabel(item.resolvedSemester)}
                          </td>
                          <td className="px-2.5 py-1.5">{item.examMonthYear}</td>
                          <td className="px-2.5 py-1.5 font-mono">{item.grade}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {unresolvedSupplementaryAttempts.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                  Unresolved Supplementary Semesters — Marked &quot;Unknown&quot; ({unresolvedSupplementaryAttempts.length})
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Swappable 1x0 common courses without regular data or unmapped codes stay &quot;Unknown&quot; instead of defaulting to S1.
                </p>
                <div className="max-h-52 overflow-y-auto border border-amber-200 dark:border-amber-800 rounded bg-white dark:bg-slate-900">
                  <table className="w-full text-[11px]">
                    <thead className="bg-amber-100/70 dark:bg-amber-950 text-left text-slate-700 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="px-2.5 py-1.5">Reg No</th>
                        <th className="px-2.5 py-1.5">Student Name</th>
                        <th className="px-2.5 py-1.5">Batch</th>
                        <th className="px-2.5 py-1.5">Branch</th>
                        <th className="px-2.5 py-1.5">Course</th>
                        <th className="px-2.5 py-1.5">Exam Session</th>
                        <th className="px-2.5 py-1.5">Grade</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {unresolvedSupplementaryAttempts.map((u) => (
                        <tr key={u.attemptId}>
                          <td className="px-2.5 py-1.5 font-mono">{u.registerNumber}</td>
                          <td className="px-2.5 py-1.5">{u.studentName}</td>
                          <td className="px-2.5 py-1.5 font-mono">{u.batchName}</td>
                          <td className="px-2.5 py-1.5 font-mono">{u.branchCode}</td>
                          <td className="px-2.5 py-1.5 font-mono font-semibold">{u.subjectCode}</td>
                          <td className="px-2.5 py-1.5">{u.examMonthYear}</td>
                          <td className="px-2.5 py-1.5 font-mono">{u.grade}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Cross-Batch Audit Evidence (Non-Destructive, Read-Only) */}
        {crossBatchEvidence.length > 0 && (
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
            <div>
              <p className="font-semibold text-slate-800 dark:text-slate-200">
                Cross-Batch Records Preserved for Audit ({crossBatchEvidence.length})
              </p>
              <p className="text-[11px] text-slate-500">
                Records whose stored batch differs from their register-number batch are preserved untouched with source evidence below.
              </p>
            </div>
            <div className="space-y-1.5">
              {crossBatchEvidence.map((ev) => (
                <div
                  key={ev.studentId}
                  className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] space-y-0.5"
                >
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    <span className="font-mono">{ev.registerNumber}</span> — {ev.name} (Stored Batch: <strong>{ev.storedBatchName}</strong> · Reg-No Batch: <strong>{ev.regDerivedBatchName}</strong> · Branch: {ev.storedBranchCode})
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">
                    Evidence: {ev.attemptsCount} result(s) · Sessions: {ev.examSessions.join(', ') || '—'} · Source files: {ev.sourceFiles.join(', ') || '—'}
                  </p>
                  <p className="text-amber-700 dark:text-amber-300">{ev.likelyCause}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Expandable 10-Row Sample Accordions */}
        <div className="space-y-1.5">
          {sampleGroups.map((grp) => {
            const isOpen = expandedGroup === grp.key;
            return (
              <div
                key={grp.key}
                className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedGroup(isOpen ? null : grp.key)}
                  className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <span>{grp.label} — Sample (max 10)</span>
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  )}
                </button>
                {isOpen && (
                  <div className="p-3 bg-white dark:bg-slate-900">
                    {grp.type === 'student'
                      ? renderStudentSampleTable(grp.samples as DiagnosticStudentSample[], 'No records in this group.')
                      : renderTeacherSampleTable(grp.samples as DiagnosticTeacherSample[], 'No teacher issues in this group.')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* STEP 3A: Cleanup Preview 1 — Students waiting for names */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Preview 1 · Students waiting for names ({cleanupPreview.placeholderStudents.length} found)
            </h2>
            <p className="text-xs text-slate-500">
              Defaults to <strong>Keep</strong> so nothing is lost. Students with exam results cannot be removed or marked inactive — upload their batch Excel sheet or send them to Match Review.
            </p>
          </div>

          {cleanupPreview.placeholderStudents.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setAllPlaceholderAction('zero_only')}
                className="px-2.5 py-1 font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 rounded cursor-pointer"
              >
                Remove 0-Result Only
              </button>
              <button
                type="button"
                onClick={() => setAllPlaceholderAction('review')}
                className="px-2.5 py-1 font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded cursor-pointer"
              >
                All Send to Review
              </button>
              <button
                type="button"
                onClick={() => setAllPlaceholderAction('keep')}
                className="px-2.5 py-1 font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded cursor-pointer"
              >
                Keep All
              </button>
            </div>
          )}
        </div>

        {cleanupPreview.placeholderStudents.length === 0 ? (
          <div className="py-3 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>No students waiting for names found.</span>
          </div>
        ) : (
          <>
            <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Register No</th>
                    <th className="py-2 px-3">Name</th>
                    <th className="py-2 px-3">Branch · Batch</th>
                    <th className="py-2 px-3 text-center">Results</th>
                    <th className="py-2 px-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {cleanupPreview.placeholderStudents.map((s) => {
                    const hasResults = s.attemptCount > 0;
                    const currentAct = placeholderActions[s.id] || 'keep';
                    return (
                      <tr key={s.id}>
                        <td className="py-1.5 px-3 font-mono font-semibold">{s.registerNumber}</td>
                        <td className="py-1.5 px-3">{s.name}</td>
                        <td className="py-1.5 px-3 font-mono text-[11px]">
                          {s.branchCode} · {s.batchName}
                        </td>
                        <td className="py-1.5 px-3 text-center font-mono">
                          {hasResults ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-bold">
                              {s.attemptCount} protected
                            </span>
                          ) : (
                            0
                          )}
                        </td>
                        <td className="py-1.5 px-3">
                          <select
                            value={currentAct}
                            onChange={(e) => {
                              const val = e.target.value as PlaceholderAction;
                              setPlaceholderActions((prev) => ({ ...prev, [s.id]: val }));
                            }}
                            className="text-xs px-2 py-1 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded"
                          >
                            <option value="keep">Keep (Waiting for name)</option>
                            <option value="review">Send to Review</option>
                            <option value="inactive" disabled={hasResults}>
                              {hasResults ? 'Mark Inactive (Blocked: has results)' : 'Mark Inactive'}
                            </option>
                            <option value="remove" disabled={hasResults}>
                              {hasResults ? 'Remove (Blocked: has results)' : 'Remove Permanently (0 results)'}
                            </option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={targetedPlaceholderChangeCount === 0}
                onClick={handleExecuteStudentCleanup}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Apply Selected Actions ({targetedPlaceholderChangeCount})
              </button>
            </div>
          </>
        )}
      </div>

      {/* STEP 3B: Cleanup Preview 2 — PENDING-* & Duplicate Student Groups */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Preview 2 · PENDING-* &amp; Duplicate Student Groups ({cleanupPreview.duplicateStudentGroups.length} found)
          </h2>
          <p className="text-xs text-slate-500">
            Matches duplicate admission numbers, exact normalized names, and PENDING-* Excel records with existing records. Confirm each group individually (all exam results are merged into the kept student).
          </p>
        </div>

        {cleanupPreview.duplicateStudentGroups.length === 0 ? (
          <div className="py-3 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>No PENDING-* or duplicate student groups detected.</span>
          </div>
        ) : (
          <div className="space-y-3">
            {cleanupPreview.duplicateStudentGroups.map((grp) => {
              const defaultKeep = grp.keeperId || getDefaultStudentKeeper(grp.students);
              const selectedKeep = dupStudentKeeper[grp.key] || defaultKeep;
              return (
                <div
                  key={grp.key}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                        &quot;{grp.nameAfterMerge || grp.students[0]?.name}&quot; —{' '}
                        <span className="text-amber-700 dark:text-amber-300 font-semibold">
                          {grp.reason}
                        </span>
                      </span>
                      {grp.nameAfterMerge && (
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium block">
                          Name after merge: <strong>{grp.nameAfterMerge}</strong> (Adm: {grp.admNoAfterMerge || '—'})
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSendStudentGroupToReview(grp.key, grp.students)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        Send to Review
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMergeStudentGroup(grp.key, grp.students)}
                        className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded cursor-pointer"
                      >
                        <GitMerge className="w-3.5 h-3.5" />
                        Confirm Merge Group
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {grp.students.map((st) => (
                      <label
                        key={st.id}
                        className={`p-2 rounded border flex items-center gap-2 cursor-pointer ${
                          selectedKeep === st.id
                            ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/40'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`keep_stu_${grp.key}`}
                          checked={selectedKeep === st.id}
                          onChange={() =>
                            setDupStudentKeeper((prev) => ({ ...prev, [grp.key]: st.id }))
                          }
                        />
                        <div className="font-mono text-[11px]">
                          <p className="font-bold font-sans text-slate-900 dark:text-slate-100">
                            {st.name}
                          </p>
                          <p className="text-slate-600 dark:text-slate-300">
                            {st.registerNumber} · {st.branchCode} · {st.batchName}
                          </p>
                          <p className="text-slate-500">
                            Adm: {st.admissionNumber || '—'} · {st.attemptCount} results
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* STEP 3C: Cleanup Preview 3 — Duplicate Teachers (Per-Group Confirm) */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Preview 3 · Duplicate Teachers ({cleanupPreview.duplicateTeacherGroups.length} group(s))
          </h2>
          <p className="text-xs text-slate-500">
            Same faculty member ignoring Ms/Mrs/Dr titles, Course Book header prefixes, initials punctuation, and spacing.
          </p>
        </div>

        {cleanupPreview.duplicateTeacherGroups.length === 0 ? (
          <div className="py-3 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>No duplicate teacher records detected.</span>
          </div>
        ) : (
          <div className="space-y-3">
            {cleanupPreview.duplicateTeacherGroups.map((grp) => {
              const defaultKeep =
                grp.teachers.find((t) => t.ktuFacultyId && !t.ktuFacultyId.startsWith('NO-ID'))?.id ||
                grp.teachers[0]?.id;
              const selectedKeep = dupTeacherKeeper[grp.normalizedName] || defaultKeep;
              return (
                <div
                  key={grp.normalizedName}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-slate-800 dark:text-slate-200">
                      Duplicate Faculty: &quot;{grp.normalizedName}&quot; ({grp.teachers.length} records)
                    </p>
                    <button
                      type="button"
                      onClick={() => handleMergeSingleTeacherGroup(grp.normalizedName, grp.teachers)}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded cursor-pointer"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                      Confirm Merge Group
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {grp.teachers.map((t) => (
                      <label
                        key={t.id}
                        className={`p-2 rounded border flex items-center gap-2 cursor-pointer ${
                          selectedKeep === t.id
                            ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/40'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`keep_t_${grp.normalizedName}`}
                          checked={selectedKeep === t.id}
                          onChange={() =>
                            setDupTeacherKeeper((prev) => ({ ...prev, [grp.normalizedName]: t.id }))
                          }
                        />
                        <div className="font-mono text-[11px]">
                          <p className="font-bold font-sans text-slate-900 dark:text-slate-100">
                            {t.name}
                          </p>
                          <p className="text-slate-500">
                            {t.ktuFacultyId} · {t.departmentCode} · {t.allocationCount} courses
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* STEP 3D: Cleanup Preview 4 — Unused Teachers */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Preview 4 · Unused Teachers ({cleanupPreview.unusedTeachers.length} with 0 courses)
            </h2>
            <p className="text-xs text-slate-500">
              Teachers currently assigned to 0 courses. Tick the ones you want to remove and confirm below.
            </p>
          </div>
          {cleanupPreview.unusedTeachers.length > 0 && (
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  if (selectedUnusedTeachers.size === cleanupPreview.unusedTeachers.length) {
                    setSelectedUnusedTeachers(new Set());
                  } else {
                    setSelectedUnusedTeachers(new Set(cleanupPreview.unusedTeachers.map((t) => t.id)));
                  }
                }}
                className="text-indigo-600 hover:underline font-semibold cursor-pointer"
              >
                {selectedUnusedTeachers.size === cleanupPreview.unusedTeachers.length
                  ? 'Deselect All'
                  : 'Select All Unused'}
              </button>
              <button
                type="button"
                disabled={selectedUnusedTeachers.size === 0}
                onClick={handleRemoveSelectedUnusedTeachers}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 rounded-lg cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Confirm Remove Selected ({selectedUnusedTeachers.size})
              </button>
            </div>
          )}
        </div>

        {cleanupPreview.unusedTeachers.length === 0 ? (
          <div className="py-3 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>Every teacher record has at least one assigned course.</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {cleanupPreview.unusedTeachers.map((t) => (
              <label
                key={t.id}
                className="p-2 rounded border border-slate-200 dark:border-slate-800 flex items-center gap-2 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selectedUnusedTeachers.has(t.id)}
                  onChange={(e) => {
                    setSelectedUnusedTeachers((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(t.id);
                      else next.delete(t.id);
                      return next;
                    });
                  }}
                />
                <div className="min-w-0">
                  <p className="font-semibold truncate">{t.name}</p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {t.ktuFacultyId} · {t.departmentCode}
                  </p>
                </div>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* STEP 4: Final Cleanup Report */}
      <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Final Cleanup Report (Current Session)
              </h2>
              <p className="text-xs text-slate-500">
                {report.lastUpdatedAt
                  ? `Last updated at ${report.lastUpdatedAt}`
                  : 'Will summarize all confirmed cleanups, merges, status syncs, branch fixes, and affected templates.'}
              </p>
            </div>
          </div>

          {diag.pendingPdfReviews > 0 && onOpenMatchReview && (
            <button
              type="button"
              onClick={onOpenMatchReview}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              Open Match Review ({diag.pendingPdfReviews})
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Teachers Cleaned</p>
            <p className="text-lg font-bold text-indigo-700 dark:text-indigo-400">
              {report.teachersCleaned}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Subjects Named</p>
            <p className="text-lg font-bold text-indigo-700 dark:text-indigo-400">
              {report.subjectsUpdated}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Status Synced</p>
            <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400">
              {report.studentsStatusUpdated}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Branches Fixed</p>
            <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400">
              {report.studentsBranchFixed}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Students Merged</p>
            <p className="text-lg font-bold text-indigo-700 dark:text-indigo-400">
              {report.studentsMerged}
            </p>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">0-Res Removed / Teachers</p>
            <p className="text-lg font-bold text-rose-700 dark:text-rose-400">
              {report.studentsRemoved} / {report.teachersRemoved + report.teachersMerged}
            </p>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
          <p className="font-semibold text-slate-800 dark:text-slate-200">
            Affects Templates Summary:
          </p>
          {report.affectedTemplates.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {report.affectedTemplates.map((num) => (
                <span
                  key={num}
                  className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-medium"
                >
                  {TEMPLATE_LABELS[num] || `Template ${num}`}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-slate-500">
              {hasAnySessionActivity
                ? 'Backup recorded; no data tables modified yet.'
                : 'No cleanup changes confirmed yet.'}
            </p>
          )}
          {report.backupFiles.length > 0 && (
            <p className="text-[11px] text-slate-500 font-mono pt-1">
              Backups saved: {report.backupFiles.join(', ')}
            </p>
          )}
        </div>
      </div>

      {/* Legacy Removed Branches (EEE / ECE) Preserved for Review */}
      {(diag.legacyBranchRecords.students.length > 0 ||
        diag.legacyBranchRecords.subjects.length > 0 ||
        diag.legacyBranchRecords.teachers.length > 0) && (
        <div className="p-4 bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl space-y-3">
          <div>
            <h2 className="text-sm font-bold text-amber-900 dark:text-amber-200">
              Legacy Branch Records for Review (EEE / ECE) — Preserved, Not Deleted
            </h2>
            <p className="text-xs text-amber-800 dark:text-amber-300">
              EEE and ECE were removed from the college&apos;s 6 official programs (AD, CE, CS, CY, MC, ME). Existing records below were kept intact for your review—you can inspect or reassign them in the Data Grid.
            </p>
          </div>

          {diag.legacyBranchRecords.students.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Students ({diag.legacyBranchRecords.students.length})
              </p>
              <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900">
                <table className="w-full text-xs text-left">
                  <thead className="bg-amber-50 dark:bg-amber-950/50 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-2.5 py-1.5">Reg No</th>
                      <th className="px-2.5 py-1.5">Adm No</th>
                      <th className="px-2.5 py-1.5">Name</th>
                      <th className="px-2.5 py-1.5">Branch</th>
                      <th className="px-2.5 py-1.5">Batch</th>
                      <th className="px-2.5 py-1.5">Results</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {diag.legacyBranchRecords.students.map((st) => (
                      <tr key={st.id}>
                        <td className="px-2.5 py-1.5 font-mono">{st.registerNumber}</td>
                        <td className="px-2.5 py-1.5 font-mono">{st.admissionNumber || '—'}</td>
                        <td className="px-2.5 py-1.5">{st.name}</td>
                        <td className="px-2.5 py-1.5 font-semibold text-amber-700 dark:text-amber-400">{st.branchCode}</td>
                        <td className="px-2.5 py-1.5">{st.batchName}</td>
                        <td className="px-2.5 py-1.5">{st.attemptCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {diag.legacyBranchRecords.subjects.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Courses ({diag.legacyBranchRecords.subjects.length})
              </p>
              <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900">
                <table className="w-full text-xs text-left">
                  <thead className="bg-amber-50 dark:bg-amber-950/50 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-2.5 py-1.5">Course Code</th>
                      <th className="px-2.5 py-1.5">Course Name</th>
                      <th className="px-2.5 py-1.5">Sem</th>
                      <th className="px-2.5 py-1.5">Branch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {diag.legacyBranchRecords.subjects.map((sub) => (
                      <tr key={sub.id}>
                        <td className="px-2.5 py-1.5 font-mono">{sub.code}</td>
                        <td className="px-2.5 py-1.5">{sub.name}</td>
                        <td className="px-2.5 py-1.5">{formatSemesterLabel(sub.semester)}</td>
                        <td className="px-2.5 py-1.5 font-semibold text-amber-700 dark:text-amber-400">{sub.branchCode}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {diag.legacyBranchRecords.teachers.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Teachers ({diag.legacyBranchRecords.teachers.length})
              </p>
              <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900">
                <table className="w-full text-xs text-left">
                  <thead className="bg-amber-50 dark:bg-amber-950/50 text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="px-2.5 py-1.5">Name</th>
                      <th className="px-2.5 py-1.5">KTU ID</th>
                      <th className="px-2.5 py-1.5">Department</th>
                      <th className="px-2.5 py-1.5">Courses</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {diag.legacyBranchRecords.teachers.map((t) => (
                      <tr key={t.id}>
                        <td className="px-2.5 py-1.5">{t.name}</td>
                        <td className="px-2.5 py-1.5 font-mono">{t.ktuFacultyId}</td>
                        <td className="px-2.5 py-1.5 font-semibold text-amber-700 dark:text-amber-400">{t.departmentCode}</td>
                        <td className="px-2.5 py-1.5">{t.allocationCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
