'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gift, Plus, X } from 'lucide-react';
import { type GiftCatalogItem, adminGiftUpsertSchema } from '@/types/admin';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminEmptyState,
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  PaginationBar,
  StatusBadge,
} from '@/components/ui';

interface GiftFormState {
  id?: string;
  name: string;
  description: string;
  iconKey: string;
  coinCost: string;
  tier: 'standard' | 'featured';
  active: boolean;
}

const EMPTY_GIFT: GiftFormState = {
  name: '',
  description: '',
  iconKey: 'sparkles',
  coinCost: '25',
  tier: 'standard',
  active: true,
};

export default function GiftCatalogueManagementPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [page, setPage] = useState(1);
  const [formState, setFormState] = useState<GiftFormState | null>(null);

  const giftsQuery = useQuery({
    queryKey: ['admin', 'gifts', { statusFilter, page }],
    queryFn: () => adminApi.listGifts({ status: statusFilter, page, pageSize: 20 }),
  });

  const saveMutation = useMutation({
    mutationFn: async (state: GiftFormState) => {
      const payload = {
        name: state.name.trim(),
        description: state.description.trim(),
        iconKey: state.iconKey.trim(),
        coinCost: Number.parseInt(state.coinCost, 10),
        tier: state.tier,
        active: state.active,
      };
      if (state.id) {
        return adminApi.updateGift(state.id, payload);
      }
      return adminApi.createGift(payload);
    },
    onSuccess: () => {
      setFormState(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'gifts'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
  });

  const gifts = giftsQuery.data?.gifts ?? [];

  const parsedForm = formState
    ? adminGiftUpsertSchema.safeParse({
        name: formState.name,
        description: formState.description,
        iconKey: formState.iconKey,
        coinCost: Number.parseInt(formState.coinCost, 10) || 0,
        tier: formState.tier,
        active: formState.active,
      })
    : null;

  return (
    <AdminShell title="Gift Catalogue Management">
      {(operator) => {
        const isAdmin = operator.role === 'admin';
        return (
          <>
            <div className="panel">
              <div className="panel-header">
                <div className="toolbar-filters">
                  <select
                    aria-label="Filter gift status"
                    className="select"
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value as 'all' | 'active' | 'inactive');
                      setPage(1);
                    }}
                  >
                    <option value="all">All gifts</option>
                    <option value="active">Active only</option>
                    <option value="inactive">Inactive only</option>
                  </select>
                </div>

                {isAdmin ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setFormState({ ...EMPTY_GIFT })}
                  >
                    <Plus size={15} />
                    <span>Add Virtual Gift</span>
                  </button>
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Read-only for moderator role
                  </span>
                )}
              </div>

              {giftsQuery.isPending ? (
                <AdminLoadingPanel label="Loading gift catalogue..." />
              ) : giftsQuery.isError ? (
                <AdminErrorPanel
                  title="Could not load gifts"
                  message={getAdminErrorMessage(giftsQuery.error)}
                  onRetry={() => void giftsQuery.refetch()}
                />
              ) : gifts.length === 0 ? (
                <AdminEmptyState
                  icon={<Gift size={20} strokeWidth={1.75} />}
                  title="No virtual gifts configured"
                  body="Create virtual gifts priced in demo coins for room participants."
                  action={
                    isAdmin ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setFormState({ ...EMPTY_GIFT })}
                      >
                        Add Virtual Gift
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
                          <th>Gift</th>
                          <th>Icon Key</th>
                          <th>Tier</th>
                          <th>Demo Coin Cost</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {gifts.map((g: GiftCatalogItem) => (
                          <tr key={g.id}>
                            <td>
                              <div style={{ fontWeight: 600 }}>{g.name}</div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                {g.description}
                              </div>
                            </td>
                            <td className="mono" style={{ fontSize: 12 }}>
                              {g.iconKey}
                            </td>
                            <td>
                              <StatusBadge value={g.tier} />
                            </td>
                            <td className="tabular" style={{ fontWeight: 600 }}>
                              {g.coinCost.toLocaleString()} coins
                            </td>
                            <td>
                              <StatusBadge value={g.active ? 'active' : 'inactive'} />
                            </td>
                            <td>
                              {isAdmin ? (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() =>
                                    setFormState({
                                      id: g.id,
                                      name: g.name,
                                      description: g.description,
                                      iconKey: g.iconKey,
                                      coinCost: String(g.coinCost),
                                      tier: g.tier,
                                      active: g.active,
                                    })
                                  }
                                >
                                  Edit
                                </button>
                              ) : (
                                <span style={{ color: 'var(--text-muted)' }}>—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar pagination={giftsQuery.data?.pagination} onPageChange={setPage} />
                </>
              )}
            </div>

            {formState ? (
              <div
                className="modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Edit virtual gift"
              >
                <div className="modal-card">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
                      {formState.id ? 'Edit Virtual Gift' : 'Create Virtual Gift'}
                    </h2>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        saveMutation.reset();
                        setFormState(null);
                      }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {saveMutation.isError ? (
                    <div className="banner banner-danger">
                      {getAdminErrorMessage(saveMutation.error)}
                    </div>
                  ) : null}

                  <div className="field">
                    <label htmlFor="gift-name">Gift name</label>
                    <input
                      id="gift-name"
                      className="input"
                      value={formState.name}
                      onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                      placeholder="Warm Coffee"
                      maxLength={40}
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="gift-desc">Description</label>
                    <input
                      id="gift-desc"
                      className="input"
                      value={formState.description}
                      onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                      placeholder="Show appreciation for a thoughtful speaker"
                      maxLength={120}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div className="field">
                      <label htmlFor="gift-cost">Demo coin cost</label>
                      <input
                        id="gift-cost"
                        type="number"
                        className="input"
                        min={1}
                        value={formState.coinCost}
                        onChange={(e) => setFormState({ ...formState, coinCost: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="gift-tier">Tier</label>
                      <select
                        id="gift-tier"
                        className="select"
                        value={formState.tier}
                        onChange={(e) =>
                          setFormState({
                            ...formState,
                            tier: e.target.value as 'standard' | 'featured',
                          })
                        }
                      >
                        <option value="standard">standard</option>
                        <option value="featured">featured</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div className="field">
                      <label htmlFor="gift-icon">Icon key</label>
                      <input
                        id="gift-icon"
                        className="input"
                        value={formState.iconKey}
                        onChange={(e) => setFormState({ ...formState, iconKey: e.target.value })}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="gift-active">Availability</label>
                      <select
                        id="gift-active"
                        className="select"
                        value={formState.active ? 'active' : 'inactive'}
                        onChange={(e) =>
                          setFormState({ ...formState, active: e.target.value === 'active' })
                        }
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </div>
                  </div>

                  <div className="modal-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        saveMutation.reset();
                        setFormState(null);
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!parsedForm?.success || saveMutation.isPending}
                      onClick={() => saveMutation.mutate(formState)}
                    >
                      {saveMutation.isPending ? 'Saving...' : 'Save Gift'}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </>
        );
      }}
    </AdminShell>
  );
}
