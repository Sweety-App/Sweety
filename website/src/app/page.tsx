'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Flag, RefreshCw } from 'lucide-react';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminEmptyState,
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  StatusBadge,
} from '@/components/ui';

export default function AdminDashboardPage() {
  const overviewQuery = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: adminApi.getOverview,
  });

  const data = overviewQuery.data;

  return (
    <AdminShell
      title="Dashboard"
      actions={
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={overviewQuery.isFetching}
          onClick={() => void overviewQuery.refetch()}
        >
          <RefreshCw size={14} strokeWidth={1.75} />
          <span>{overviewQuery.isFetching ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      }
    >
      {() =>
        overviewQuery.isPending ? (
          <AdminLoadingPanel label="Loading platform overview..." />
        ) : overviewQuery.isError || !data ? (
          <AdminErrorPanel
            title="Could not load dashboard metrics"
            message={
              overviewQuery.error
                ? getAdminErrorMessage(overviewQuery.error)
                : 'Overview unavailable.'
            }
            onRetry={() => void overviewQuery.refetch()}
          />
        ) : (
          <>
            <section aria-label="Platform metrics" className="metrics-grid">
              <div className="metric-card">
                <span className="metric-label">Registered users</span>
                <span className="metric-value">
                  {data.metrics.registeredUsers.toLocaleString()}
                </span>
              </div>
              <div className="metric-card">
                <span className="metric-label">Active users</span>
                <span className="metric-value">{data.metrics.activeUsers.toLocaleString()}</span>
              </div>
              <div className="metric-card">
                <span className="metric-label">Currently live rooms</span>
                <span className="metric-value">{data.metrics.liveRooms.toLocaleString()}</span>
              </div>
              <div className="metric-card">
                <span className="metric-label">Open reports</span>
                <span
                  className="metric-value"
                  style={{
                    color:
                      data.metrics.openReports > 0 ? 'var(--status-danger)' : 'var(--text-primary)',
                  }}
                >
                  {data.metrics.openReports.toLocaleString()}
                </span>
              </div>
              <div className="metric-card">
                <span className="metric-label">Demo gift transactions</span>
                <span className="metric-value">
                  {data.metrics.demoGiftTransactions.toLocaleString()}
                </span>
              </div>
            </section>

            <div className="detail-grid">
              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">Recent Open Reports</h2>
                  <Link href="/reports" className="btn btn-ghost btn-sm">
                    View Queue
                  </Link>
                </div>

                {data.recentOpenReports.length === 0 ? (
                  <AdminEmptyState
                    icon={<Flag size={20} strokeWidth={1.75} />}
                    title="No open reports"
                    body="All safety reports have been reviewed."
                  />
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Target</th>
                          <th>Reason</th>
                          <th>Status</th>
                          <th>Submitted</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recentOpenReports.map((report) => (
                          <tr key={report.id}>
                            <td>
                              <div style={{ fontWeight: 500 }}>{report.targetPreview}</div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                {report.targetType.replace(/_/g, ' ')}
                              </div>
                            </td>
                            <td>{report.reason.replace(/_/g, ' ')}</td>
                            <td>
                              <StatusBadge value={report.status} />
                            </td>
                            <td className="tabular" style={{ color: 'var(--text-secondary)' }}>
                              {new Date(report.createdAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">Recent Admin Audit Logs</h2>
                  <Link href="/audit-logs" className="btn btn-ghost btn-sm">
                    Full Audit Log
                  </Link>
                </div>

                {data.recentAuditLogs.length === 0 ? (
                  <AdminEmptyState
                    icon={<ClipboardList size={20} strokeWidth={1.75} />}
                    title="No audit events yet"
                    body="Administrative actions will be recorded here."
                  />
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Actor</th>
                          <th>Action</th>
                          <th>Reason</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recentAuditLogs.map((log) => (
                          <tr key={log.id}>
                            <td>@{log.actorUsername}</td>
                            <td>
                              <StatusBadge value={log.action} tone="accent" />
                            </td>
                            <td style={{ color: 'var(--text-secondary)' }}>{log.reason}</td>
                            <td className="tabular" style={{ color: 'var(--text-muted)' }}>
                              {new Date(log.createdAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </>
        )
      }
    </AdminShell>
  );
}
