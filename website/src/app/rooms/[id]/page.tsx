'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MessageSquare, Users } from 'lucide-react';
import type { RoomParticipant } from '@/types/admin';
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

export default function RoomDetailsPage() {
  const { id = '' } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [kickTarget, setKickTarget] = useState<RoomParticipant | null>(null);

  const roomQuery = useQuery({
    queryKey: ['admin', 'room', id],
    queryFn: () => adminApi.getRoom(id),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'room', id] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'rooms'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
  };

  const closeMutation = useMutation({
    mutationFn: (reason: string) => adminApi.forceCloseRoom(id, reason),
    onSuccess: () => {
      setCloseModalOpen(false);
      invalidate();
    },
  });

  const kickMutation = useMutation({
    mutationFn: ({ userId, reason }: { userId: string; reason: string }) =>
      adminApi.kickRoomParticipant(id, userId, reason),
    onSuccess: () => {
      setKickTarget(null);
      invalidate();
    },
  });

  const room = roomQuery.data?.room;

  return (
    <AdminShell
      title={room ? `Room: ${room.title}` : 'Room Details'}
      actions={
        <div style={{ display: 'flex', gap: 8 }}>
          <Link href="/rooms" className="btn btn-secondary btn-sm">
            <ArrowLeft size={14} />
            <span>Back to Rooms</span>
          </Link>
          {room?.status === 'live' ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => setCloseModalOpen(true)}
            >
              Force-Close Room
            </button>
          ) : null}
        </div>
      }
    >
      {() =>
        roomQuery.isPending ? (
          <AdminLoadingPanel label="Loading room details..." />
        ) : roomQuery.isError || !room ? (
          <AdminErrorPanel
            title="Could not load room"
            message={roomQuery.error ? getAdminErrorMessage(roomQuery.error) : 'Room not found.'}
            onRetry={() => void roomQuery.refetch()}
          />
        ) : (
          <>
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">{room.title}</h2>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {room.category.toUpperCase()} · <span className="mono">{room.id}</span>
                  </div>
                </div>
                <StatusBadge value={room.status} />
              </div>
              <div className="panel-body">
                <dl
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                    gap: 16,
                    margin: 0,
                  }}
                >
                  <div>
                    <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>Host</dt>
                    <dd style={{ margin: 0 }}>
                      <Link
                        href={`/users/${room.host.id}`}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                      >
                        <UserAvatar
                          name={room.host.displayName}
                          avatarId={room.host.avatarId}
                          size={28}
                        />
                        <span>@{room.host.username}</span>
                      </Link>
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Speakers / Capacity
                    </dt>
                    <dd className="tabular" style={{ margin: 0 }}>
                      {room.speakerCount} / {room.maxSpeakers}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>Participants</dt>
                    <dd className="tabular" style={{ margin: 0 }}>
                      {room.participantCount}
                    </dd>
                  </div>
                  <div>
                    <dt style={{ fontSize: 12, color: 'var(--text-muted)' }}>Started</dt>
                    <dd className="tabular" style={{ margin: 0 }}>
                      {new Date(room.startedAt).toLocaleString()}
                    </dd>
                  </div>
                </dl>
                {room.topicNote ? (
                  <p style={{ margin: '16px 0 0', color: 'var(--text-secondary)' }}>
                    Topic note: {room.topicNote}
                  </p>
                ) : null}
              </div>
            </section>

            <div className="detail-grid">
              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">Participants ({room.participants.length})</h2>
                </div>
                {room.participants.length === 0 ? (
                  <AdminEmptyState
                    icon={<Users size={20} strokeWidth={1.75} />}
                    title="No active participants"
                    body="No users are currently in this room."
                  />
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>User</th>
                          <th>Role</th>
                          <th>Mic</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {room.participants.map((p) => (
                          <tr key={p.userId}>
                            <td>
                              <Link
                                href={`/users/${p.userId}`}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                              >
                                <UserAvatar
                                  name={p.displayName}
                                  avatarId={p.avatarId}
                                  size={28}
                                />
                                <span>@{p.username}</span>
                              </Link>
                            </td>
                            <td>
                              <StatusBadge value={p.role} tone="accent" />
                            </td>
                            <td>{p.isMuted ? 'Muted' : 'Unmuted'}</td>
                            <td>
                              {room.status === 'live' && p.role !== 'host' ? (
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() => setKickTarget(p)}
                                >
                                  Kick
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
                )}
              </section>

              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">Recent Room Chat</h2>
                </div>
                {room.recentMessages.length === 0 ? (
                  <AdminEmptyState
                    icon={<MessageSquare size={20} strokeWidth={1.75} />}
                    title="No room messages"
                    body="Text messages sent inside this room appear here."
                  />
                ) : (
                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Sender</th>
                          <th>Message</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {room.recentMessages.map((msg) => (
                          <tr key={msg.id}>
                            <td>
                              <Link
                                href={`/users/${msg.sender.id}`}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                              >
                                <UserAvatar
                                  name={msg.sender.displayName}
                                  avatarId={msg.sender.avatarId}
                                  size={28}
                                />
                                <span>@{msg.sender.username}</span>
                              </Link>
                            </td>
                            <td>{msg.body}</td>
                            <td className="tabular" style={{ color: 'var(--text-muted)' }}>
                              {new Date(msg.createdAt).toLocaleTimeString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            <ConfirmActionModal
              open={closeModalOpen}
              title={`Force-close "${room.title}"?`}
              description="Immediately terminates LiveKit audio and disconnects all room participants."
              confirmLabel="Force-Close Room"
              loading={closeMutation.isPending}
              error={closeMutation.isError ? getAdminErrorMessage(closeMutation.error) : null}
              onConfirm={(reason) => closeMutation.mutate(reason)}
              onClose={() => {
                closeMutation.reset();
                setCloseModalOpen(false);
              }}
            />

            <ConfirmActionModal
              open={Boolean(kickTarget)}
              title={`Kick @${kickTarget?.username ?? ''} from room?`}
              description="Removes the participant from the active room and records an audit log."
              confirmLabel="Kick Participant"
              loading={kickMutation.isPending}
              error={kickMutation.isError ? getAdminErrorMessage(kickMutation.error) : null}
              onConfirm={(reason) => {
                if (kickTarget) kickMutation.mutate({ userId: kickTarget.userId, reason });
              }}
              onClose={() => {
                kickMutation.reset();
                setKickTarget(null);
              }}
            />
          </>
        )
      }
    </AdminShell>
  );
}
