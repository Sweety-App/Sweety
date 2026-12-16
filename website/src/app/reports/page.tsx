'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag, Search, X } from 'lucide-react';
import {
  type AdminReportRow,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  type ReportStatus,
  type ReportTargetType,
  adminResolveReportSchema,
} from '@/types/admin';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminEmptyState,
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  PaginationBar,
  StatusBadge,
  UserAvatar,
} from '@/components/ui';

export default function ReportsModerationPage() {
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ReportStatus | 'all'>('open');
  const [targetType, setTargetType] = useState<ReportTargetType | 'all'>('all');
  const [page, setPage] = useState(1);

  const [selected, setSelected] = useState<AdminReportRow | null>(null);
  const [nextStatus, setNextStatus] = useState<'under_review' | 'resolved' | 'dismissed'>(
    'resolved',
  );
  const [linkedAction, setLinkedAction] = useState<
    'none' | 'suspend_user' | 'ban_user' | 'close_room'
  >('none');
  const [resolutionNote, setResolutionNote] = useState('');

  const reportsQuery = useQuery({
    queryKey: ['admin', 'reports', { q, status, targetType, page }],
    queryFn: () => adminApi.listReports({ q, status, targetType, page, pageSize: 20 }),
  });

  const resolveMutation = useMutation({
    mutationFn: () =>
      adminApi.resolveReport(selected!.id, {
        status: nextStatus,
        resolutionNote: resolutionNote.trim(),
        linkedAction,
      }),
    onSuccess: () => {
      setSelected(null);
      setResolutionNote('');
      setLinkedAction('none');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const parsedResolution = adminResolveReportSchema.safeParse({
    status: nextStatus,
    resolutionNote,
    linkedAction,
  });

  const reports = reportsQuery.data?.reports ?? [];

  const openTriage = (report: AdminReportRow) => {
    setSelected(report);
    setNextStatus(report.status === 'open' ? 'resolved' : 'resolved');
    setLinkedAction('none');
    setResolutionNote(report.resolutionNote ?? '');
    resolveMutation.reset();
  };

  return (
    <AdminShell title="Reports & Moderation">
      {() => (
        <>
          <div className="panel">
            <div className="panel-header">
              <form
                className="toolbar-filters"
                onSubmit={(e) => {
                  e.preventDefault();
                  setPage(1);
                  setQ(searchInput.trim());
                }}
              >
                <input
                  type="text"
                  className="input"
                  placeholder="Search target, @reporter, or details..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  style={{ minWidth: 250 }}
                />
                <button type="submit" className="btn btn-secondary">
                  <Search size={15} />
                  <span>Search</span>
                </button>
              </form>

              <div className="toolbar-filters">
                <select
                  aria-label="Filter by report status"
                  className="select"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as ReportStatus | 'all');
                    setPage(1);
                  }}
                >
                  <option value="all">All statuses</option>
                  {REPORT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by target type"
                  className="select"
                  value={targetType}
                  onChange={(e) => {
                    setTargetType(e.target.value as ReportTargetType | 'all');
                    setPage(1);
                  }}
                >
                  <option value="all">All target types</option>
                  {REPORT_TARGET_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {reportsQuery.isPending ? (
              <AdminLoadingPanel label="Loading moderation queue..." />
            ) : reportsQuery.isError ? (
              <AdminErrorPanel
                title="Could not load reports"
                message={getAdminErrorMessage(reportsQuery.error)}
                onRetry={() => void reportsQuery.refetch()}
              />
            ) : reports.length === 0 ? (
              <AdminEmptyState
                icon={<Flag size={20} strokeWidth={1.75} />}
                title="No reports match filters"
                body="Switch report status or clear search filters to review earlier cases."
                action={
                  q || status !== 'open' || targetType !== 'all' ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setSearchInput('');
                        setQ('');
                        setStatus('open');
                        setTargetType('all');
                        setPage(1);
                      }}
                    >
                      Reset Queue Filters
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Target</th>
                        <th>Reason</th>
                        <th>Reporter</th>
                        <th>Status</th>
                        <th>Submitted</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reports.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{r.targetPreview}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {r.targetType.replace(/_/g, ' ')} ·{' '}
                              {r.targetUserId ? (
                                <Link href={`/users/${r.targetUserId}`}>Inspect User</Link>
                              ) : r.targetRoomId ? (
                                <Link href={`/rooms/${r.targetRoomId}`}>Inspect Room</Link>
                              ) : (
                                <span className="mono">{r.targetId}</span>
                              )}
                            </div>
                          </td>
                          <td>{r.reason.replace(/_/g, ' ')}</td>
                          <td>
                            <Link
                              href={`/users/${r.reporter.id}`}
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                            >
                              <UserAvatar
                                name={r.reporter.displayName}
                                avatarId={r.reporter.avatarId}
                                size={28}
                              />
                              <span>@{r.reporter.username}</span>
                            </Link>
                          </td>
                          <td>
                            <StatusBadge value={r.status} />
                          </td>
                          <td className="tabular" style={{ color: 'var(--text-secondary)' }}>
                            {new Date(r.createdAt).toLocaleString()}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => openTriage(r)}
                            >
                              Review
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar pagination={reportsQuery.data?.pagination} onPageChange={setPage} />
              </>
            )}
          </div>

          {selected ? (
            <div
              className="modal-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="Review report"
            >
              <div className="modal-card" style={{ maxWidth: 540 }}>
                <div
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Moderation Review</h2>
                  <button type="button" className="btn btn-sm" onClick={() => setSelected(null)}>
                    <X size={16} />
                  </button>
                </div>

                <div
                  style={{
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 'var(--radius-md)',
                    padding: 12,
                    fontSize: 13,
                    display: 'grid',
                    gap: 6,
                  }}
                >
                  <div>
                    <strong>Target:</strong> {selected.targetPreview} ({selected.targetType})
                  </div>
                  <div>
                    <strong>Reason:</strong> {selected.reason.replace(/_/g, ' ')}
                  </div>
                  <div>
                    <strong>Reporter details:</strong>{' '}
                    {selected.details || 'No additional notes submitted.'}
                  </div>
                </div>

                {resolveMutation.isError ? (
                  <div className="banner banner-danger">
                    {getAdminErrorMessage(resolveMutation.error)}
                  </div>
                ) : null}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div className="field">
                    <label htmlFor="triage-status">Resolution status</label>
                    <select
                      id="triage-status"
                      className="select"
                      value={nextStatus}
                      onChange={(e) =>
                        setNextStatus(e.target.value as 'under_review' | 'resolved' | 'dismissed')
                      }
                    >
                      <option value="under_review">Under Review</option>
                      <option value="resolved">Resolved</option>
                      <option value="dismissed">Dismissed</option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="triage-action">Enforcement action</label>
                    <select
                      id="triage-action"
                      className="select"
                      value={linkedAction}
                      onChange={(e) =>
                        setLinkedAction(
                          e.target.value as 'none' | 'suspend_user' | 'ban_user' | 'close_room',
                        )
                      }
                    >
                      <option value="none">No direct enforcement</option>
                      {selected.targetUserId ? (
                        <>
                          <option value="suspend_user">Suspend target user</option>
                          <option value="ban_user">Ban target user</option>
                        </>
                      ) : null}
                      {selected.targetRoomId ? (
                        <option value="close_room">Force-close target room</option>
                      ) : null}
                    </select>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="triage-note">Resolution note (recorded in audit log)</label>
                  <textarea
                    id="triage-note"
                    className="textarea"
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Document review findings and action taken..."
                    maxLength={300}
                  />
                </div>

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSelected(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`btn ${linkedAction !== 'none' ? 'btn-danger' : 'btn-primary'}`}
                    disabled={!parsedResolution.success || resolveMutation.isPending}
                    onClick={() => resolveMutation.mutate()}
                  >
                    {resolveMutation.isPending ? 'Applying...' : 'Submit Decision'}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </AdminShell>
  );
}
