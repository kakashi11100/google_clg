/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { UserRole } from './types';
import { dbService } from './services/db';
import { Header } from './components/common/Header';
import { Sidebar } from './components/common/Sidebar';
import { PrincipalOfficeView } from './components/views/PrincipalOfficeView';
import { IngestionView } from './components/views/IngestionView';
import { DataEditorView } from './components/views/DataEditorView';
import { VerificationView } from './components/views/VerificationView';
import { AuditTrailView } from './components/views/AuditTrailView';

export default function App() {
  const [currentRole, setCurrentRole] = useState<UserRole>('principal');
  const [activeView, setActiveView] = useState<string>('reports');
  const [hasUnsavedGridEdits, setHasUnsavedGridEdits] = useState<boolean>(false);
  const [ingestionTarget, setIngestionTarget] = useState<{ batchName?: string; branchCode?: string } | null>(null);
  const [pendingNav, setPendingNav] = useState<
    | { type: 'role'; role: UserRole }
    | { type: 'view'; view: string }
    | null
  >(null);
  const [, setDbVersion] = useState<number>(0);

  useEffect(() => {
    const unsubscribe = dbService.subscribe(() => {
      setDbVersion((v) => v + 1);
    });
    return unsubscribe;
  }, []);

  const applyRoleChange = (newRole: UserRole) => {
    setHasUnsavedGridEdits(false);
    setCurrentRole(newRole);
    if (newRole === 'principal') {
      setActiveView('reports');
    } else {
      setActiveView('ingestion');
    }
  };

  const handleRoleChange = (newRole: UserRole) => {
    if (activeView === 'data-editor' && hasUnsavedGridEdits && newRole !== currentRole) {
      setPendingNav({ type: 'role', role: newRole });
      return;
    }
    applyRoleChange(newRole);
  };

  const handleSelectView = (view: string) => {
    if (currentRole === 'principal') {
      setActiveView('reports');
      return;
    }
    if (activeView === 'data-editor' && view !== 'data-editor' && hasUnsavedGridEdits) {
      setPendingNav({ type: 'view', view });
      return;
    }
    if (view !== 'data-editor') {
      setHasUnsavedGridEdits(false);
    }
    setActiveView(view);
  };

  const confirmPendingNavigation = () => {
    if (!pendingNav) return;
    if (pendingNav.type === 'role') {
      applyRoleChange(pendingNav.role);
    } else {
      setHasUnsavedGridEdits(false);
      setActiveView(pendingNav.view);
    }
    setPendingNav(null);
  };

  const teacherMigrationNotice = dbService.getTeacherMigrationNotice();
  const cyberMigrationNotice = dbService.getCyberMigrationNotice();
  const xlsxStatusMigrationNotice = dbService.getXlsxStatusMigrationNotice();
  const dataAuditNotice = dbService.getDataAuditMigrationNotice();
  const saveError = dbService.getLastSaveError();

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans">
      <Header
        currentRole={currentRole}
        onRoleChange={handleRoleChange}
        activeView={activeView}
      />

      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        <Sidebar
          currentRole={currentRole}
          activeView={activeView}
          onSelectView={handleSelectView}
        />

        <main
          className={`flex-1 overflow-y-auto bg-slate-50/70 dark:bg-slate-950 ${
            currentRole === 'admin' && activeView === 'data-editor'
              ? 'p-3 sm:p-4 md:p-5'
              : 'p-4 sm:p-6 md:p-8'
          }`}
        >
          <div
            className={
              currentRole === 'admin' && activeView === 'data-editor'
                ? 'w-full'
                : 'max-w-7xl mx-auto'
            }
          >
            {saveError && (
              <div className="mb-4 px-4 py-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200 text-xs shadow-xs">
                <p className="font-bold">Storage save warning</p>
                <p className="mt-0.5 text-rose-800 dark:text-rose-300">{saveError}</p>
              </div>
            )}

            {teacherMigrationNotice && (
              <div className="mb-4 px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 flex items-start justify-between gap-3 text-xs shadow-xs">
                <div className="space-y-1">
                  <p className="font-bold">
                    Teacher names cleaned: {teacherMigrationNotice.fixedCount} fixed, {teacherMigrationNotice.mergedCount} merged
                  </p>
                  {teacherMigrationNotice.samples.length > 0 && (
                    <p className="text-emerald-800 dark:text-emerald-300">
                      Sample faculty: {teacherMigrationNotice.samples.join(' · ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dbService.dismissTeacherMigrationNotice()}
                  aria-label="Dismiss teacher cleanup notice"
                  className="px-2 py-0.5 text-xs font-semibold rounded border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100 dark:hover:bg-emerald-900 cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {cyberMigrationNotice && (
              <div className="mb-4 px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 flex items-start justify-between gap-3 text-xs shadow-xs">
                <div className="space-y-1">
                  <p className="font-bold">
                    Cyber Security fixed: {cyberMigrationNotice.movedCount} student{cyberMigrationNotice.movedCount === 1 ? '' : 's'} moved from CC to CY
                  </p>
                  <p className="text-emerald-800 dark:text-emerald-300">
                    CC: {cyberMigrationNotice.beforeCounts.cc} → {cyberMigrationNotice.afterCounts.cc} · CY: {cyberMigrationNotice.beforeCounts.cy} → {cyberMigrationNotice.afterCounts.cy} · Unassigned: {cyberMigrationNotice.beforeCounts.unassigned} → {cyberMigrationNotice.afterCounts.unassigned}
                    {cyberMigrationNotice.movedRegisterNumbers.length > 0 &&
                      ` (${cyberMigrationNotice.movedRegisterNumbers.slice(0, 12).join(', ')}${cyberMigrationNotice.movedRegisterNumbers.length > 12 ? ` +${cyberMigrationNotice.movedRegisterNumbers.length - 12} more` : ''})`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dbService.dismissCyberMigrationNotice()}
                  aria-label="Dismiss Cyber Security migration notice"
                  className="px-2 py-0.5 text-xs font-semibold rounded border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100 dark:hover:bg-emerald-900 cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {xlsxStatusMigrationNotice && (
              <div className="mb-4 px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 flex items-start justify-between gap-3 text-xs shadow-xs">
                <div className="space-y-1">
                  <p className="font-bold">
                    Excel student list restored to Active: {xlsxStatusMigrationNotice.restoredCount} student{xlsxStatusMigrationNotice.restoredCount === 1 ? '' : 's'} ({xlsxStatusMigrationNotice.batches.join(', ')})
                  </p>
                  <p className="text-emerald-800 dark:text-emerald-300">
                    Only students uploaded via .xlsx file were moved back to Active (original batch labels kept for Templates 2–5). PDF-only passed-out students remain Graduated.
                    {xlsxStatusMigrationNotice.sampleNames.length > 0 &&
                      ` Samples: ${xlsxStatusMigrationNotice.sampleNames.join(' · ')}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => dbService.dismissXlsxStatusMigrationNotice()}
                  aria-label="Dismiss Excel student status migration notice"
                  className="px-2 py-0.5 text-xs font-semibold rounded border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100 dark:hover:bg-emerald-900 cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {dataAuditNotice && (
              <div className="mb-4 px-4 py-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 flex items-start justify-between gap-3 text-xs shadow-xs">
                <div className="space-y-1">
                  <p className="font-bold">
                    Data audit cleanup completed (backup saved: {dataAuditNotice.backupFile})
                  </p>
                  <p className="text-emerald-800 dark:text-emerald-300">
                    Names cleaned: {dataAuditNotice.cleanedNamesCount} · Subjects updated: {dataAuditNotice.fixedSubjectsCount} ({dataAuditNotice.commonSubjectsCount} split to branches · {dataAuditNotice.filledSubjectNamesCount || 0} names filled) · Attempt sems fixed: {dataAuditNotice.fixedAttemptsSemCount} (Unknown: {dataAuditNotice.beforeStats ? `${dataAuditNotice.beforeStats.unknownSuppCount} → ` : ''}{dataAuditNotice.unresolvedSupplementaryCount}) · Attempt AYs fixed: {dataAuditNotice.fixedAttemptsAyCount} · Grade points synced: {dataAuditNotice.fixedGradePointsCount} · Alloc AYs fixed: {dataAuditNotice.fixedAllocationsAyCount} · Teacher depts derived: {dataAuditNotice.fixedTeacherDeptCount}
                    {dataAuditNotice.suppBySourceAfter &&
                      ` · Supp sources [reg:${dataAuditNotice.suppBySourceAfter.regular_attempt || 0}, batch:${dataAuditNotice.suppBySourceAfter.batch_mode || 0}, book:${dataAuditNotice.suppBySourceAfter.course_book || 0}, code:${dataAuditNotice.suppBySourceAfter.ktu_code_pattern || 0}, unknown:${dataAuditNotice.suppBySourceAfter.unknown || 0}]`}
                    {dataAuditNotice.removedJunkCourses.length > 0 &&
                      ` · Invalid course codes purged: ${dataAuditNotice.removedJunkCourses.join(', ')}`}
                    {dataAuditNotice.lateralPlaceholderCount > 0 &&
                      ` · Lateral placeholders queued in Match Review: ${dataAuditNotice.lateralPlaceholderCount}`}
                  </p>
                  {dataAuditNotice.beforeStats && dataAuditNotice.afterStats && (
                    <p className="text-emerald-800 dark:text-emerald-300 font-mono text-[11px]">
                      Before → After: T3 2025-26 S7/S8 reg {dataAuditNotice.beforeStats.t3S7S8RegCount} → {dataAuditNotice.afterStats.t3S7S8RegCount} · T4 2022-26 S8 reg {dataAuditNotice.beforeStats.t4S8RegCount} → {dataAuditNotice.afterStats.t4S8RegCount} · T2 Supp (S1:{dataAuditNotice.beforeStats.t2SuppBySem[1] || 0}→{dataAuditNotice.afterStats.t2SuppBySem[1] || 0}, S2:{dataAuditNotice.beforeStats.t2SuppBySem[2] || 0}→{dataAuditNotice.afterStats.t2SuppBySem[2] || 0}, S3–S8:{[3,4,5,6,7,8].reduce((s,k)=>s+(dataAuditNotice.beforeStats?.t2SuppBySem[k]||0),0)}→{[3,4,5,6,7,8].reduce((s,k)=>s+(dataAuditNotice.afterStats?.t2SuppBySem[k]||0),0)}, Unknown:{dataAuditNotice.beforeStats.t2UnknownBacklogs ?? dataAuditNotice.beforeStats.unknownSuppCount}→{dataAuditNotice.afterStats.t2UnknownBacklogs ?? dataAuditNotice.afterStats.unknownSuppCount}) · Subjects at S1: {dataAuditNotice.beforeStats.subjectsAtS1Count} → {dataAuditNotice.afterStats.subjectsAtS1Count} · Missing subject names: {dataAuditNotice.beforeStats.missingSubjectNamesCount ?? 0} → {dataAuditNotice.afterStats.missingSubjectNamesCount ?? 0}
                    </p>
                  )}
                  {dataAuditNotice.cleanedNameSamples.length > 0 && (
                    <p className="text-emerald-800 dark:text-emerald-300">
                      Sample names:{' '}
                      {dataAuditNotice.cleanedNameSamples
                        .slice(0, 4)
                        .map((s) => `${s.registerNumber}: "${s.before}" → "${s.after}"`)
                        .join(' · ')}
                    </p>
                  )}
                  {dataAuditNotice.crossBatchEvidence.length > 0 && (
                    <p className="text-amber-800 dark:text-amber-300 font-medium">
                      Cross-batch record preserved for review:{' '}
                      {dataAuditNotice.crossBatchEvidence
                        .slice(0, 3)
                        .map(
                          (ev) =>
                            `${ev.registerNumber} (${ev.name}, stored batch ${ev.storedBatchName} vs reg batch ${ev.regDerivedBatchName}: ${ev.likelyCause})`
                        )
                        .join(' · ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dbService.dismissDataAuditMigrationNotice()}
                  aria-label="Dismiss data audit migration notice"
                  className="px-2 py-0.5 text-xs font-semibold rounded border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100 dark:hover:bg-emerald-900 cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {currentRole === 'principal' && <PrincipalOfficeView />}

            {currentRole === 'admin' && activeView === 'ingestion' && (
              <IngestionView
                targetContext={ingestionTarget}
                onClearTargetContext={() => setIngestionTarget(null)}
              />
            )}
            {currentRole === 'admin' && activeView === 'data-editor' && (
              <DataEditorView
                currentRole={currentRole}
                onUnsavedChange={setHasUnsavedGridEdits}
              />
            )}
            {currentRole === 'admin' && activeView === 'verification' && (
              <VerificationView
                onNavigateToIngestion={(target) => {
                  setIngestionTarget(target || null);
                  handleSelectView('ingestion');
                }}
              />
            )}
            {currentRole === 'admin' && activeView === 'audit-trail' && <AuditTrailView />}
          </div>
        </main>
      </div>

      {pendingNav && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-sm p-5 space-y-4 shadow-lg">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Unsaved Data Grid Changes
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              You have unsaved staged edits in the Data Grid. Discard them and leave?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingNav(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
              >
                Stay
              </button>
              <button
                type="button"
                onClick={confirmPendingNavigation}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                Discard & Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
