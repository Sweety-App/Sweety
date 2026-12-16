'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import {
  PLATFORM_ROLES,
  type PlatformRole,
  type UserAccountStatus,
  adminWalletAdjustSchema,
} from '@/types/admin';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminEmptyState,
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  ConfirmActionModal,
  StatusBadge,
  UserAvatar,
} from '@/components/ui';

export default function UserDetailsPage() {
  const { id = '' } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [statusModal, setStatusModal] = useState<UserAccountStatus | null>(null);
  const [roleDraft, setRoleDraft] = useState<PlatformRole | null>(null);
  const [roleConfirmOpen, setRoleConfirmOpen] = useState(false);

  const [coinDeltaText, setCoinDeltaText] = useState('');
  const [coinReason, setCoinReason] = useState('');
  const [coinConfirmOpen, setCoinConfirmOpen] = useState(false);

  const userQuery = useQuery({
    queryKey: ['admin', 'user', id],
    queryFn: () => adminApi.getUser(id),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'user', id] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
  };

  const statusMutation = useMutation({
    mutationFn: ({ nextStatus, reason }: { nextStatus: UserAccountStatus; reason: string }) =>
      adminApi.updateUserStatus(id, { status: nextStatus, reason }),
    onSuccess: () => {
      setStatusModal(null);
      invalidate();
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ nextRole, reason }: { nextRole: PlatformRole; reason: string }) =>
      adminApi.updateUserRole(id, { role: nextRole, reason }),
    onSuccess: () => {
      setRoleConfirmOpen(false);
      setRoleDraft(null);
      invalidate();
    },
  });

  const walletMutation = useMutation({
    mutationFn: ({ delta, reason }: { delta: number; reason: string }) =>
      adminApi.adjustUserWallet(id, { delta, reason }),
    onSuccess: () => {
      setCoinConfirmOpen(false);
      setCoinDeltaText('');
      setCoinReason('');
      invalidate();
    },
  });

  const user = userQuery.data?.user;
  const parsedDelta = Number.parseInt(coinDeltaText, 10);
  const walletValidation = adminWalletAdjustSchema.safeParse({
    delta: Number.isNaN(parsedDelta) ? 0 : parsedDelta,
    reason: coinReason,
  });

  return (
    <AdminShell
      title={user ? `User: @${user.username}` : 'User Details'}
      actions={
        <Link href="/users" className="btn btn-secondary btn-sm">
          <ArrowLeft size={14} />
          <span>Back to Users</span>
        </Link>
      }
    >
      {(operator) =>
        userQuery.isPending ? (
          <AdminLoadingPanel label="Loading user profile..." />
        ) : userQuery.isError || !user ? (
          <AdminErrorPanel
            title="Could not load user"
            message={userQuery.error ? getAdminErrorMessage(userQuery.error) : 'User not found.'}
            onRetry={() => void userQuery.refetch()}
          />
        ) : (
          <>
            <div className="detail-grid">
              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">Account Summary</h2>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <StatusBadge value={user.role} />
                    <StatusBadge value={user.status} />
                  </div>
                </div>
                <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <UserAvatar name={user.displayName} avatarId={user.avatarId} size={56} />
                    <div>
                      <div style={{ fontSize: 18, fontWeight: 700 }}>{user.displayName}</div>
                      <div style={{ color: 'var(--text-secondary)' }}>@{user.username}</div>
                    </div>
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {user.bio || 'No bio provided.'}
                  </div>
                  <dl
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 12,
                      margin: 0,
                      paddingTop: 12,
                      borderTop: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>User ID</dt>
                      <dd className="mono" style={{ margin: 0, fontSize: 12 }}>
                        {user.id}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>Masked Phone</dt>
                      <dd className="tabular" style={{ margin: 0 }}>
                        {user.phoneMasked}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Demo Coin Balance
                      </dt>
                      <dd className="tabular" style={{ margin: 0, fontWeight: 600 }}>
                        {user.coinBalance.toLocaleString()}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>Reports Against</dt>
                      <dd className="tabular" style={{ margin: 0 }}>
                        {user.reportsAgainstCount}
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Friends / Hosted Rooms
                      </dt>
                      <dd className="tabular" style={{ margin: 0 }}>
                        {user.friendsCount} friends · {user.roomsHostedCount} rooms
                      </dd>
                    </div>
                    <div>
                      <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>Active Room</dt>
                      <dd style={{ margin: 0 }}>
                        {user.activeRoomId ? (
                          <Link href={`/rooms/${user.activeRoomId}`}>Inspect Live Room</Link>
                        ) : (
                          'None'
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>
              </section>

              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">Moderation & Controls</h2>
                </div>
                <div
                  className="panel-body"
                  style={{ display: 'flex', flexDirection: 'column', gap: 20 }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontWeight: 600 }}>Account Status</div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {user.status !== 'active' ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setStatusModal('active')}
                        >
                          Restore Active
                        </button>
                      ) : null}
                      {user.status !== 'suspended' ? (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => setStatusModal('suspended')}
                        >
                          Suspend User
                        </button>
                      ) : null}
                      {user.status !== 'banned' ? (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => setStatusModal('banned')}
                        >
                          Ban Permanently
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {operator.role === 'admin' ? (
                    <>
                      <div
                        style={{
                          paddingTop: 16,
                          borderTop: '1px solid var(--border-subtle)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>Platform Role (Admin only)</div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <select
                            aria-label="Platform role"
                            className="select"
                            value={roleDraft ?? user.role}
                            onChange={(e) => setRoleDraft(e.target.value as PlatformRole)}
                          >
                            {PLATFORM_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={!roleDraft || roleDraft === user.role}
                            onClick={() => setRoleConfirmOpen(true)}
                          >
                            Update Role
                          </button>
                        </div>
                      </div>

                      <div
                        style={{
                          paddingTop: 16,
                          borderTop: '1px solid var(--border-subtle)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>Demo Coin Adjustment (Admin only)</div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <input
                            type="number"
                            className="input"
                            placeholder="+500 or -200"
                            value={coinDeltaText}
                            onChange={(e) => setCoinDeltaText(e.target.value)}
                            style={{ width: 150 }}
                          />
                          <input
                            type="text"
                            className="input"
                            placeholder="Audit reason (min 5 chars)"
                            value={coinReason}
                            onChange={(e) => setCoinReason(e.target.value)}
                            style={{ flex: 1 }}
                          />
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={!walletValidation.success}
                            onClick={() => setCoinConfirmOpen(true)}
                          >
                            Apply
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="banner banner-warning">
                      Role changes and demo coin adjustments require{' '}
                      <span className="mono">admin</span> role.
                    </div>
                  )}
                </div>
              </section>
            </div>

            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">Recent Moderation & Audit Events</h2>
              </div>
              {user.recentActions.length === 0 ? (
                <AdminEmptyState
                  icon={<ClipboardList size={20} strokeWidth={1.75} />}
                  title="No moderation actions recorded"
                  body="Status, role, and demo wallet adjustments on this user appear here."
                />
              ) : (
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Timestamp</th>
                        <th>Actor</th>
                        <th>Action</th>
                        <th>Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {user.recentActions.map((act) => (
                        <tr key={act.id}>
                          <td className="tabular">{new Date(act.createdAt).toLocaleString()}</td>
                          <td>@{act.actorUsername}</td>
                          <td>
                            <StatusBadge value={act.action} tone="accent" />
                          </td>
                          <td>{act.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <ConfirmActionModal
              open={Boolean(statusModal)}
              title={`Set @${user.username} status to ${statusModal ?? ''}?`}
              description="This immediately updates account access and writes an immutable entry to admin audit logs."
              confirmLabel={`Confirm ${statusModal ?? ''}`}
              danger={statusModal !== 'active'}
              loading={statusMutation.isPending}
              error={statusMutation.isError ? getAdminErrorMessage(statusMutation.error) : null}
              onConfirm={(reason) => {
                if (statusModal) statusMutation.mutate({ nextStatus: statusModal, reason });
              }}
              onClose={() => {
                statusMutation.reset();
                setStatusModal(null);
              }}
            />

            <ConfirmActionModal
              open={roleConfirmOpen}
              title={`Change @${user.username} role to ${roleDraft ?? ''}?`}
              description="Updating platform roles changes access to administrative surfaces."
              confirmLabel="Update Role"
              danger={false}
              loading={roleMutation.isPending}
              error={roleMutation.isError ? getAdminErrorMessage(roleMutation.error) : null}
              onConfirm={(reason) => {
                if (roleDraft) roleMutation.mutate({ nextRole: roleDraft, reason });
              }}
              onClose={() => {
                roleMutation.reset();
                setRoleConfirmOpen(false);
              }}
            />

            <ConfirmActionModal
              open={coinConfirmOpen}
              title={`Adjust @${user.username} demo coins by ${parsedDelta >= 0 ? `+${parsedDelta}` : parsedDelta}?`}
              description={`Recorded reason: "${coinReason}". This creates an immutable ledger entry.`}
              confirmLabel="Apply Coin Adjustment"
              danger={parsedDelta < 0}
              requireReason={false}
              loading={walletMutation.isPending}
              error={walletMutation.isError ? getAdminErrorMessage(walletMutation.error) : null}
              onConfirm={() => {
                if (walletValidation.success) {
                  walletMutation.mutate(walletValidation.data);
                }
              }}
              onClose={() => {
                walletMutation.reset();
                setCoinConfirmOpen(false);
              }}
            />
          </>
        )
      }
    </AdminShell>
  );
}
