'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardList, Search } from 'lucide-react';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminEmptyState,
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  PaginationBar,
  StatusBadge,
} from '@/components/ui';

const ACTION_FILTERS = [
  'all',
  'user_status_change',
  'user_role_change',
  'wallet_adjustment',
  'room_force_close',
  'room_participant_kick',
  'report_resolved',
  'gift_updated',
  'settings_updated',
] as const;

export default function AdminAuditLogsPage() {
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [action, setAction] = useState<string>('all');
  const [page, setPage] = useState(1);

  const logsQuery = useQuery({
    queryKey: ['admin', 'audit-logs', { q, action, page }],
    queryFn: () => adminApi.listAuditLogs({ q, action, page, pageSize: 25 }),
  });

  const logs = logsQuery.data?.logs ?? [];

  return (
    <AdminShell title="Admin Audit Logs">
      {() => (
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
                placeholder="Search actor, target ID, or reason..."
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
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Immutable trail</span>
              <select
                aria-label="Filter by action"
                className="select"
                value={action}
                onChange={(e) => {
                  setAction(e.target.value);
                  setPage(1);
                }}
              >
                {ACTION_FILTERS.map((act) => (
                  <option key={act} value={act}>
                    {act === 'all' ? 'All actions' : act}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {logsQuery.isPending ? (
            <AdminLoadingPanel label="Loading audit log entries..." />
          ) : logsQuery.isError ? (
            <AdminErrorPanel
              title="Could not load audit logs"
              message={getAdminErrorMessage(logsQuery.error)}
              onRetry={() => void logsQuery.refetch()}
            />
          ) : logs.length === 0 ? (
            <AdminEmptyState
              icon={<ClipboardList size={20} strokeWidth={1.75} />}
              title="No audit logs found"
              body="All mutating administrative actions appear here with actor and reason metadata."
              action={
                q || action !== 'all' ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setSearchInput('');
                      setQ('');
                      setAction('all');
                      setPage(1);
                    }}
                  >
                    Reset Filters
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
                      <th>Timestamp</th>
                      <th>Actor</th>
                      <th>Action</th>
                      <th>Target</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td className="tabular" style={{ color: 'var(--text-secondary)' }}>
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td>
                          <div style={{ fontWeight: 500 }}>@{log.actorUsername}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {log.actorRole}
                          </div>
                        </td>
                        <td>
                          <StatusBadge value={log.action} tone="accent" />
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          {log.targetType}:{log.targetId}
                        </td>
                        <td>{log.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar pagination={logsQuery.data?.pagination} onPageChange={setPage} />
            </>
          )}
        </div>
      )}
    </AdminShell>
  );
}
