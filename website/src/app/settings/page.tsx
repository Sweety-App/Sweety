'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type AdminPlatformSettings,
  adminChangePasswordSchema,
  adminSettingsUpdateSchema,
} from '@/types/admin';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  ConfirmActionModal,
  StatusBadge,
} from '@/components/ui';

export default function AdminSettingsPage() {
  const queryClient = useQueryClient();

  const settingsQuery = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: adminApi.getSettings,
  });

  const [draft, setDraft] = useState<Omit<AdminPlatformSettings, 'updatedAt'> | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    if (settingsQuery.data?.settings && !draft) {
      const s = settingsQuery.data.settings;
      setDraft({
        welcomeDemoCoins: s.welcomeDemoCoins,
        demoRefillAmount: s.demoRefillAmount,
        demoRefillCooldownHours: s.demoRefillCooldownHours,
        // defaultMaxSpeakers: s.defaultMaxSpeakers,
        roomChatMessagesPer10s: s.roomChatMessagesPer10s,
      });
    }
  }, [settingsQuery.data?.settings, draft]);

  const updateSettingsMutation = useMutation({
    mutationFn: (reason: string) =>
      adminApi.updateSettings({
        ...draft!,
        reason,
      }),
    onSuccess: ({ settings }) => {
      setConfirmOpen(false);
      setDraft({
        welcomeDemoCoins: settings.welcomeDemoCoins,
        demoRefillAmount: settings.demoRefillAmount,
        demoRefillCooldownHours: settings.demoRefillCooldownHours,
        // defaultMaxSpeakers: settings.defaultMaxSpeakers,
        roomChatMessagesPer10s: settings.roomChatMessagesPer10s,
      });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'settings'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const passwordMutation = useMutation({
    mutationFn: () =>
      adminApi.changePassword({
        currentPassword,
        newPassword,
      }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
    },
  });

  const saved = settingsQuery.data?.settings;
  const isDirty = Boolean(
    saved &&
    draft &&
    (saved.welcomeDemoCoins !== draft.welcomeDemoCoins ||
      saved.demoRefillAmount !== draft.demoRefillAmount ||
      saved.demoRefillCooldownHours !== draft.demoRefillCooldownHours ||
      // saved.defaultMaxSpeakers !== draft.defaultMaxSpeakers ||
      saved.roomChatMessagesPer10s !== draft.roomChatMessagesPer10s),
  );

  const settingsValidation = draft
    ? adminSettingsUpdateSchema.safeParse({ ...draft, reason: 'Preview validation' })
    : null;
  const passwordValidation = adminChangePasswordSchema.safeParse({
    currentPassword,
    newPassword,
  });

  return (
    <AdminShell title="Admin Settings">
      {(operator) => {
        const isAdmin = operator.role === 'admin';
        return (
          <div className="detail-grid">
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">Platform Demo & Safety Defaults</h2>
                {saved ? (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Updated {new Date(saved.updatedAt).toLocaleDateString()}
                  </span>
                ) : null}
              </div>

              {settingsQuery.isPending || !draft ? (
                <AdminLoadingPanel label="Loading platform settings..." />
              ) : settingsQuery.isError ? (
                <AdminErrorPanel
                  title="Could not load settings"
                  message={getAdminErrorMessage(settingsQuery.error)}
                  onRetry={() => void settingsQuery.refetch()}
                />
              ) : (
                <div
                  className="panel-body"
                  style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
                >
                  {!isAdmin ? (
                    <div className="banner banner-warning">
                      Platform defaults can only be modified by an{' '}
                      <span className="mono">admin</span>.
                    </div>
                  ) : null}

                  {updateSettingsMutation.isSuccess && !isDirty ? (
                    <div className="banner banner-live">
                      Platform settings saved and recorded in audit logs.
                    </div>
                  ) : null}

                  <div className="field">
                    <label htmlFor="set-welcome-coins">Welcome demo coin grant (new users)</label>
                    <input
                      id="set-welcome-coins"
                      type="number"
                      className="input"
                      disabled={!isAdmin}
                      value={draft.welcomeDemoCoins}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          welcomeDemoCoins: Number.parseInt(e.target.value, 10) || 0,
                        })
                      }
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div className="field">
                      <label htmlFor="set-refill-amt">Demo refill amount</label>
                      <input
                        id="set-refill-amt"
                        type="number"
                        className="input"
                        disabled={!isAdmin}
                        value={draft.demoRefillAmount}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            demoRefillAmount: Number.parseInt(e.target.value, 10) || 0,
                          })
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="set-refill-cd">Refill cooldown (hours)</label>
                      <input
                        id="set-refill-cd"
                        type="number"
                        className="input"
                        disabled={!isAdmin}
                        value={draft.demoRefillCooldownHours}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            demoRefillCooldownHours: Number.parseInt(e.target.value, 10) || 0,
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div className="field">
                      <label htmlFor="set-max-speakers">Default max speakers (2–8)</label>
                      <input
                        id="set-max-speakers"
                        type="number"
                        className="input"
                        disabled={!isAdmin}
                        value={draft.defaultMaxSpeakers}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            defaultMaxSpeakers: Number.parseInt(e.target.value, 10) || 2,
                          })
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="set-chat-rate">Chat messages / 10s rate limit</label>
                      <input
                        id="set-chat-rate"
                        type="number"
                        className="input"
                        disabled={!isAdmin}
                        value={draft.roomChatMessagesPer10s}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            roomChatMessagesPer10s: Number.parseInt(e.target.value, 10) || 1,
                          })
                        }
                      />
                    </div>
                  </div> */}

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!isAdmin || !isDirty || !settingsValidation?.success}
                    onClick={() => setConfirmOpen(true)}
                  >
                    Save Platform Defaults
                  </button>
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">Operator Security</h2>
                <StatusBadge value={operator.role} />
              </div>
              <div
                className="panel-body"
                style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
              >
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Signed in as <strong>{operator.displayName}</strong> ({operator.email})
                </div>

                {passwordMutation.isError ? (
                  <div className="banner banner-danger">
                    {getAdminErrorMessage(passwordMutation.error)}
                  </div>
                ) : null}
                {passwordMutation.isSuccess ? (
                  <div className="banner banner-live">Password updated successfully.</div>
                ) : null}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (passwordValidation.success) passwordMutation.mutate();
                  }}
                  style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                  <div className="field">
                    <label htmlFor="cur-pw">Current password</label>
                    <input
                      id="cur-pw"
                      type="password"
                      className="input"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-pw">New password (min 10 characters)</label>
                    <input
                      id="new-pw"
                      type="password"
                      className="input"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-secondary"
                    disabled={!passwordValidation.success || passwordMutation.isPending}
                  >
                    {passwordMutation.isPending ? 'Updating...' : 'Update Operator Password'}
                  </button>
                </form>
              </div>
            </section>

            <ConfirmActionModal
              open={confirmOpen}
              title="Apply platform defaults?"
              description="These runtime limits affect newly registered demo wallets, room creation defaults, and chat rate limits."
              confirmLabel="Save Settings"
              danger={false}
              loading={updateSettingsMutation.isPending}
              error={
                updateSettingsMutation.isError
                  ? getAdminErrorMessage(updateSettingsMutation.error)
                  : null
              }
              onConfirm={(reason) => updateSettingsMutation.mutate(reason)}
              onClose={() => {
                updateSettingsMutation.reset();
                setConfirmOpen(false);
              }}
            />
          </div>
        );
      }}
    </AdminShell>
  );
}
