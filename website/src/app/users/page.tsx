'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, Users } from 'lucide-react';
import {
  type AdminUserRow,
  PLATFORM_ROLES,
  type PlatformRole,
  USER_ACCOUNT_STATUSES,
  type UserAccountStatus,
} from '@/types/admin';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminEmptyState,
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  ConfirmActionModal,
  PaginationBar,
  StatusBadge,
  UserAvatar,
} from '@/components/ui';

export default function UserManagementPage() {
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<UserAccountStatus | 'all'>('all');
  const [role, setRole] = useState<PlatformRole | 'all'>('all');
  const [page, setPage] = useState(1);

  const [modalTarget, setModalTarget] = useState<{
    user: AdminUserRow;
    nextStatus: UserAccountStatus;
  } | null>(null);

  const usersQuery = useQuery({
    queryKey: ['admin', 'users', { q, status, role, page }],
    queryFn: () => adminApi.listUsers({ q, status, role, page, pageSize: 20 }),
  });

  const statusMutation = useMutation({
    mutationFn: ({
      userId,
      nextStatus,
      reason,
    }: {
      userId: string;
      nextStatus: UserAccountStatus;
      reason: string;
    }) => adminApi.updateUserStatus(userId, { status: nextStatus, reason }),
    onSuccess: () => {
      setModalTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
    },
  });

  const users = usersQuery.data?.users ?? [];

  return (
    <AdminShell title="User Management">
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
                  placeholder="Search @username, name, or ID..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  style={{ minWidth: 240 }}
                />
                <button type="submit" className="btn btn-secondary">
                  <Search size={15} />
                  <span>Search</span>
                </button>
              </form>

              <div className="toolbar-filters">
                <select
                  aria-label="Filter by status"
                  className="select"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as UserAccountStatus | 'all');
                    setPage(1);
                  }}
                >
                  <option value="all">All statuses</option>
                  {USER_ACCOUNT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by role"
                  className="select"
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value as PlatformRole | 'all');
                    setPage(1);
                  }}
                >
                  <option value="all">All roles</option>
                  {PLATFORM_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {usersQuery.isPending ? (
              <AdminLoadingPanel label="Loading user directory..." />
            ) : usersQuery.isError ? (
              <AdminErrorPanel
                title="Could not load users"
                message={getAdminErrorMessage(usersQuery.error)}
                onRetry={() => void usersQuery.refetch()}
              />
            ) : users.length === 0 ? (
              <AdminEmptyState
                icon={<Users size={20} strokeWidth={1.75} />}
                title="No matching users"
                body="Adjust search criteria or clear status/role filters."
                action={
                  q || status !== 'all' || role !== 'all' ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setSearchInput('');
                        setQ('');
                        setStatus('all');
                        setRole('all');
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
                        <th>User</th>
                        <th>Role</th>
                        <th>Status</th>
                        <th>Demo Coins</th>
                        <th>Reports</th>
                        <th>Joined</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <UserAvatar name={u.displayName} avatarId={u.avatarId} size={36} />
                              <div>
                                <div style={{ fontWeight: 600 }}>{u.displayName}</div>
                                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                  @{u.username} · {u.phoneMasked}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <StatusBadge value={u.role} />
                          </td>
                          <td>
                            <StatusBadge value={u.status} />
                          </td>
                          <td className="tabular">{u.coinBalance.toLocaleString()}</td>
                          <td className="tabular">{u.reportsAgainstCount}</td>
                          <td className="tabular" style={{ color: 'var(--text-secondary)' }}>
                            {new Date(u.createdAt).toLocaleDateString()}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <Link href={`/users/${u.id}`} className="btn btn-secondary btn-sm">
                                Details
                              </Link>
                              {u.status === 'active' ? (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() =>
                                    setModalTarget({ user: u, nextStatus: 'suspended' })
                                  }
                                >
                                  Suspend
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => setModalTarget({ user: u, nextStatus: 'active' })}
                                >
                                  Restore
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar pagination={usersQuery.data?.pagination} onPageChange={setPage} />
              </>
            )}
          </div>

          <ConfirmActionModal
            open={Boolean(modalTarget)}
            title={
              modalTarget?.nextStatus === 'suspended'
                ? `Suspend @${modalTarget.user.username}?`
                : `Restore @${modalTarget?.user.username ?? ''}?`
            }
            description={
              modalTarget?.nextStatus === 'suspended'
                ? 'Suspending revokes active sessions, disconnects active rooms, and blocks sign-in.'
                : 'Restoring reactivates login and platform access for this account.'
            }
            confirmLabel={modalTarget?.nextStatus === 'suspended' ? 'Suspend User' : 'Restore User'}
            danger={modalTarget?.nextStatus === 'suspended'}
            loading={statusMutation.isPending}
            error={statusMutation.isError ? getAdminErrorMessage(statusMutation.error) : null}
            onConfirm={(reason) => {
              if (!modalTarget) return;
              statusMutation.mutate({
                userId: modalTarget.user.id,
                nextStatus: modalTarget.nextStatus,
                reason,
              });
            }}
            onClose={() => {
              statusMutation.reset();
              setModalTarget(null);
            }}
          />
        </>
      )}
    </AdminShell>
  );
}
