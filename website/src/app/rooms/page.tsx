'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Radio, Search } from 'lucide-react';
import { type AdminRoomRow, ROOM_CATEGORIES, type RoomCategory, type RoomStatus } from '@/types/admin';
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

export default function LiveRoomManagementPage() {
  const queryClient = useQueryClient();
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<RoomStatus | 'all'>('live');
  const [category, setCategory] = useState<RoomCategory | 'all'>('all');
  const [page, setPage] = useState(1);
  const [closeTarget, setCloseTarget] = useState<AdminRoomRow | null>(null);

  const roomsQuery = useQuery({
    queryKey: ['admin', 'rooms', { q, status, category, page }],
    queryFn: () => adminApi.listRooms({ q, status, category, page, pageSize: 20 }),
  });

  const closeMutation = useMutation({
    mutationFn: ({ roomId, reason }: { roomId: string; reason: string }) =>
      adminApi.forceCloseRoom(roomId, reason),
    onSuccess: () => {
      setCloseTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'rooms'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
    },
  });

  const rooms = roomsQuery.data?.rooms ?? [];

  return (
    <AdminShell title="Live Room Management">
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
                  placeholder="Search room title or @host..."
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
                  aria-label="Filter by room status"
                  className="select"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value as RoomStatus | 'all');
                    setPage(1);
                  }}
                >
                  <option value="live">Live rooms</option>
                  <option value="created">Draft rooms</option>
                  <option value="ended">Ended rooms</option>
                  <option value="expired">Expired rooms</option>
                  <option value="all">All rooms</option>
                </select>

                <select
                  aria-label="Filter by category"
                  className="select"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value as RoomCategory | 'all');
                    setPage(1);
                  }}
                >
                  <option value="all">All categories</option>
                  {ROOM_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {roomsQuery.isPending ? (
              <AdminLoadingPanel label="Loading voice rooms..." />
            ) : roomsQuery.isError ? (
              <AdminErrorPanel
                title="Could not load rooms"
                message={getAdminErrorMessage(roomsQuery.error)}
                onRetry={() => void roomsQuery.refetch()}
              />
            ) : rooms.length === 0 ? (
              <AdminEmptyState
                icon={<Radio size={20} strokeWidth={1.75} />}
                title="No rooms found"
                body="No voice rooms match the active status or category filters."
                action={
                  q || status !== 'live' || category !== 'all' ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setSearchInput('');
                        setQ('');
                        setStatus('live');
                        setCategory('all');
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
                        <th>Room</th>
                        <th>Host</th>
                        <th>Speakers</th>
                        <th>Listeners</th>
                        <th>Reports</th>
                        <th>Status</th>
                        <th>Started</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rooms.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{r.title}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {r.category} · <span className="mono">{r.id}</span>
                            </div>
                          </td>
                          <td>
                            <Link
                              href={`/users/${r.host.id}`}
                              style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                            >
                              <UserAvatar
                                name={r.host.displayName}
                                avatarId={r.host.avatarId}
                                size={28}
                              />
                              <span>@{r.host.username}</span>
                            </Link>
                          </td>
                          <td className="tabular">
                            {r.speakerCount}/{r.maxSpeakers}
                          </td>
                          <td className="tabular">{r.participantCount}</td>
                          <td className="tabular">{r.openReportsCount}</td>
                          <td>
                            <StatusBadge value={r.status} />
                          </td>
                          <td className="tabular" style={{ color: 'var(--text-secondary)' }}>
                            {new Date(r.startedAt).toLocaleString()}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <Link href={`/rooms/${r.id}`} className="btn btn-secondary btn-sm">
                                Inspect
                              </Link>
                              {r.status === 'live' ? (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() => setCloseTarget(r)}
                                >
                                  Force Close
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar pagination={roomsQuery.data?.pagination} onPageChange={setPage} />
              </>
            )}
          </div>

          <ConfirmActionModal
            open={Boolean(closeTarget)}
            title={`Force-close "${closeTarget?.title ?? ''}"?`}
            description="All speakers and listeners will be disconnected from audio and chat immediately."
            confirmLabel="Force-Close Room"
            loading={closeMutation.isPending}
            error={closeMutation.isError ? getAdminErrorMessage(closeMutation.error) : null}
            onConfirm={(reason) => {
              if (closeTarget) closeMutation.mutate({ roomId: closeTarget.id, reason });
            }}
            onClose={() => {
              closeMutation.reset();
              setCloseTarget(null);
            }}
          />
        </>
      )}
    </AdminShell>
  );
}
