import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { checkDbHealth, withTransaction } from '../src/database/connection/pool.js';
import { parseEnv } from '../src/config/env.js';
import { runMigrations } from '../src/database/connection/migrator.js';

const TEST_PORT = 55432;

describe('PostgreSQL migrations and schema integrity', () => {
  let embeddedPg: EmbeddedPostgres | null = null;
  let pgDataDir: string | null = null;
  let adminPool: Pool;
  let testPool: Pool;
  let testDbName = 'cadence_test';
  let testDbUrl = '';

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    if (externalUrl) {
      testDbUrl = externalUrl;
      testPool = new Pool({ connectionString: externalUrl });
      return;
    }

    pgDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-pg-test-'));
    embeddedPg = new EmbeddedPostgres({
      databaseDir: pgDataDir,
      user: 'postgres',
      password: 'postgres_test_password',
      port: TEST_PORT,
      persistent: false,
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      onLog: () => { },
    });

    await embeddedPg.initialise();
    await embeddedPg.start();

    adminPool = new Pool({
      connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/postgres`,
    });

    testDbName = `cadence_test_${Date.now()}`;
    await adminPool.query(`CREATE DATABASE ${testDbName}`);

    testDbUrl = `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${testDbName}`;
    testPool = new Pool({ connectionString: testDbUrl });
  }, 60_000);

  afterAll(async () => {
    if (testPool) await testPool.end();
    if (adminPool) {
      await adminPool.query(`DROP DATABASE IF EXISTS ${testDbName}`).catch(() => { });
      await adminPool.end();
    }
    if (embeddedPg) {
      await embeddedPg.stop();
    }
    if (pgDataDir) {
      await fs.rm(pgDataDir, { recursive: true, force: true }).catch(() => { });
    }
  }, 30_000);

  it('runs migrations cleanly, verifies idempotency, and rolls back bad migrations', async () => {
    const firstRun = await runMigrations(testPool);
    expect(firstRun.applied).toEqual([
      '0001_initial_schema.sql',
      '0002_seed_defaults.sql',
      '0003_user_profile_avatars.sql',
      '0004_predefined_avatars.sql',
      '0005_room_discovery_metadata.sql',
      '0006_room_lifecycle.sql',
      '0007_room_status_timestamps_flex.sql',
      '0008_voice_room_full_lifecycle.sql',
      '0009_livekit_opaque_identities.sql',
      '0010_messaging_idempotency_and_limits.sql',
      '0011_firebase_auth_migration.sql',
      '0012_friendship_hardening.sql',
      '0013_wallet_gift_hardening.sql',
      '0014_user_platform_role.sql',
      '0015_room_management_v2.sql',
      '0016_room_2_0_spaces_and_sessions.sql',
      '0017_room_10_seats_and_speaker_invitations.sql',
      '0018_diamond_wallet_rewards_and_purchases.sql',
      '0019_social_platform_transformation.sql',
      '0020_hybrid_auth_and_device_sessions.sql',
      '0021_auth_session_event_types.sql',
      '0022_tweo_unified_hosts_xp_and_seats.sql',
      '0023_live_room_2_0_upgrade.sql',
      '0024_independent_open_seating.sql',
      '0025_immutable_session_owner.sql',
      '0026_space_kick_and_block_rules.sql',
      '0027_room_roles_seats_and_presence.sql',
      '0028_repair_space_owner_memberships.sql',
      '0029_additional_features.sql',
    ]);
    expect(firstRun.alreadyApplied).toEqual([]);

    const secondRun = await runMigrations(testPool);
    expect(secondRun.applied).toEqual([]);
    expect(secondRun.alreadyApplied).toEqual([
      '0001_initial_schema.sql',
      '0002_seed_defaults.sql',
      '0003_user_profile_avatars.sql',
      '0004_predefined_avatars.sql',
      '0005_room_discovery_metadata.sql',
      '0006_room_lifecycle.sql',
      '0007_room_status_timestamps_flex.sql',
      '0008_voice_room_full_lifecycle.sql',
      '0009_livekit_opaque_identities.sql',
      '0010_messaging_idempotency_and_limits.sql',
      '0011_firebase_auth_migration.sql',
      '0012_friendship_hardening.sql',
      '0013_wallet_gift_hardening.sql',
      '0014_user_platform_role.sql',
      '0015_room_management_v2.sql',
      '0016_room_2_0_spaces_and_sessions.sql',
      '0017_room_10_seats_and_speaker_invitations.sql',
      '0018_diamond_wallet_rewards_and_purchases.sql',
      '0019_social_platform_transformation.sql',
      '0020_hybrid_auth_and_device_sessions.sql',
      '0021_auth_session_event_types.sql',
      '0022_tweo_unified_hosts_xp_and_seats.sql',
      '0023_live_room_2_0_upgrade.sql',
      '0024_independent_open_seating.sql',
      '0025_immutable_session_owner.sql',
      '0026_space_kick_and_block_rules.sql',
      '0027_room_roles_seats_and_presence.sql',
      '0028_repair_space_owner_memberships.sql',
      '0029_additional_features.sql',
    ]);

    const tablesRes = await testPool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name ASC`,
    );

    const tableNames = tablesRes.rows.map((r) => r.table_name);
    expect(tableNames).not.toContain('auth_otp_challenges');
    expect(tableNames).toEqual(
      expect.arrayContaining([
        'users',
        'user_profiles',
        'auth_sessions',
        'auth_refresh_tokens',
        'auth_session_events',
        'device_push_tokens',
        'admin_users',
        'admin_permissions',
        'admin_sessions',
        'platform_settings',
        'rooms',
        'room_participants',
        'room_speaker_requests',
        'room_invitations',
        'room_invite_links',
        'room_invite_link_redemptions',
        'room_bans',
        'room_events',
        'room_outbox_events',
        'room_idempotency_keys',
        'livekit_webhook_events',
        'room_moderation_events',
        'room_messages',
        'friend_requests',
        'friendships',
        'conversations',
        'conversation_members',
        'direct_messages',
        'gifts',
        'wallet_accounts',
        'wallet_transactions',
        'diamond_packages',
        'purchase_orders',
        'reward_tasks',
        'user_task_progress',
        'reward_claims',
        'engagement_sessions',
        'gift_transactions',
        'notifications',
        'user_blocks',
        'reports',
        'admin_audit_logs',
        'spaces',
        'space_members',
        'space_invitations',
        'space_join_requests',
        'families',
        'family_members',
        'family_invitations',
        'family_announcements',
        'voice_sessions',
        'session_participants',
        'session_seats',
        'session_speaker_requests',
        'space_events',
        'session_events',
        'moderation_actions',
        'outbox_events',
        'api_idempotency_keys',
        'user_gift_inventory',
        'milestones',
        'user_milestone_progress',
        'milestone_claims',
        'task_activity_events',
        'speaker_time_segments',
        'user_follows',
        'moments',
        'moment_likes',
        'moment_comments',
        'share_actions',
        'close_friend_levels',
        'close_friend_scores',
        'close_friend_events',
        'room_backgrounds',
        'user_backgrounds',
        'games',
        'game_sessions',
        'game_participants',
        'game_invitations',
        'game_results',
        'game_achievements',
        'user_game_achievements',
        'profile_xp_ledger',
        'space_xp_ledger',
        'session_listener_milestones',
        'session_mic_activation_awards',
        'schema_migrations',
      ]),
    );

    const [dailyTaskCount, milestoneCount, bgCount, gamesCount] = await Promise.all([
      testPool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM reward_tasks WHERE task_group = 'daily' AND active = TRUE`),
      testPool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM milestones WHERE active = TRUE`),
      testPool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM room_backgrounds WHERE active = TRUE`),
      testPool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM games WHERE active = TRUE`),
    ]);
    expect(Number(dailyTaskCount.rows[0]?.count)).toBe(11);
    expect(Number(milestoneCount.rows[0]?.count)).toBe(5);
    expect(Number(bgCount.rows[0]?.count)).toBe(4);
    expect(Number(gamesCount.rows[0]?.count)).toBe(5);

    const packageCount = await testPool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM diamond_packages WHERE active = TRUE`,
    );
    expect(Number(packageCount.rows[0]?.count)).toBe(6);

    const giftsCount = await testPool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM gifts',
    );
    expect(Number(giftsCount.rows[0]?.count)).toBe(8);

    const settingsRow = await testPool.query<{ welcome_demo_coins: number }>(
      'SELECT welcome_demo_coins FROM platform_settings WHERE id = 1',
    );
    expect(settingsRow.rows[0]?.welcome_demo_coins).toBe(1000);

    // Tamper & rollback check in temporary migration folder
    const tmpMigrations = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-mig-tmp-'));
    try {
      await fs.writeFile(
        path.join(tmpMigrations, '0001_initial_schema.sql'),
        '-- tampered sql',
        'utf8',
      );
      await expect(runMigrations(testPool, tmpMigrations)).rejects.toThrow(
        /Migration checksum mismatch/,
      );

      // Copy exact checksums for 0001, 0002 and 0003, then test failing 0004 rollback
      const realMigrationsDir = path.resolve(__dirname, '../src/database/migrations');
      await fs.copyFile(
        path.join(realMigrationsDir, '0001_initial_schema.sql'),
        path.join(tmpMigrations, '0001_initial_schema.sql'),
      );
      await fs.copyFile(
        path.join(realMigrationsDir, '0002_seed_defaults.sql'),
        path.join(tmpMigrations, '0002_seed_defaults.sql'),
      );
      await fs.copyFile(
        path.join(realMigrationsDir, '0003_user_profile_avatars.sql'),
        path.join(tmpMigrations, '0003_user_profile_avatars.sql'),
      );
      await fs.copyFile(
        path.join(realMigrationsDir, '0004_predefined_avatars.sql'),
        path.join(tmpMigrations, '0004_predefined_avatars.sql'),
      );
      await fs.copyFile(
        path.join(realMigrationsDir, '0005_room_discovery_metadata.sql'),
        path.join(tmpMigrations, '0005_room_discovery_metadata.sql'),
      );
      await fs.copyFile(
        path.join(realMigrationsDir, '0006_room_lifecycle.sql'),
        path.join(tmpMigrations, '0006_room_lifecycle.sql'),
      );
      await fs.copyFile(
        path.join(realMigrationsDir, '0007_room_status_timestamps_flex.sql'),
        path.join(tmpMigrations, '0007_room_status_timestamps_flex.sql'),
      );
      await fs.copyFile(
        path.join(realMigrationsDir, '0008_voice_room_full_lifecycle.sql'),
        path.join(tmpMigrations, '0008_voice_room_full_lifecycle.sql'),
      );
      await fs.writeFile(
        path.join(tmpMigrations, '0009_broken.sql'),
        'CREATE TABLE should_roll_back (id INT); INVALID SQL SYNTAX HERE;',
        'utf8',
      );

      await expect(runMigrations(testPool, tmpMigrations)).rejects.toThrow();

      const rolledBackCheck = await testPool.query<{ exists: boolean }>(
        `SELECT EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'should_roll_back'
        ) AS exists`,
      );
      expect(rolledBackCheck.rows[0]?.exists).toBe(false);
    } finally {
      await fs.rm(tmpMigrations, { recursive: true, force: true });
    }
  });

  it('enforces constraints, uniqueness, and transaction-safe wallet and room invariants', async () => {
    const userARes = await testPool.query<{ id: string }>(
      `INSERT INTO users (firebase_uid, email, email_verified, auth_provider, username, profile_completed)
       VALUES ($1, $2, TRUE, 'password', $3, TRUE) RETURNING id`,
      ['fb_mig_user_a', 'aarav_mig@cadence.app', 'Aarav_Host'],
    );
    const userA = userARes.rows[0]!.id;

    const userBRes = await testPool.query<{ id: string }>(
      `INSERT INTO users (firebase_uid, email, email_verified, auth_provider, username, profile_completed)
       VALUES ($1, $2, TRUE, 'google', $3, TRUE) RETURNING id`,
      ['fb_mig_user_b', 'maya_mig@cadence.app', 'Maya_Listener'],
    );
    const userB = userBRes.rows[0]!.id;

    // Unique Firebase UID and case-insensitive unique email & username
    await expect(
      testPool.query(
        `INSERT INTO users (firebase_uid, email, auth_provider) VALUES ($1, $2, 'password')`,
        ['fb_mig_user_a', 'other@cadence.app'],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    await expect(
      testPool.query(
        `INSERT INTO users (firebase_uid, email, auth_provider) VALUES ($1, $2, 'google')`,
        ['fb_mig_user_c', 'AARAV_MIG@CADENCE.APP'],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    await expect(
      testPool.query(
        `INSERT INTO users (firebase_uid, email, auth_provider, username) VALUES ($1, $2, 'password', $3)`,
        ['fb_mig_user_c', 'c_mig@cadence.app', 'aarav_host'],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    // Profiles and wallets (verify avatar_id default, CHECK constraint, and removed avatar_object_key)
    await testPool.query(
      `INSERT INTO user_profiles (user_id, display_name) VALUES ($1, $2), ($3, $4)`,
      [userA, 'Aarav', userB, 'Maya'],
    );
    const defaultAvatarCheck = await testPool.query<{ avatar_id: string }>(
      `SELECT avatar_id FROM user_profiles WHERE user_id = $1`,
      [userA],
    );
    expect(defaultAvatarCheck.rows[0]?.avatar_id).toBe('avatar_01');

    const objectKeyColCheck = await testPool.query<{ exists: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'user_profiles' AND column_name = 'avatar_object_key'
      ) AS exists`,
    );
    expect(objectKeyColCheck.rows[0]?.exists).toBe(false);

    await expect(
      testPool.query(`UPDATE user_profiles SET avatar_id = 'invalid_avatar' WHERE user_id = $1`, [
        userA,
      ]),
    ).rejects.toMatchObject({ code: '23514' });

    await testPool.query(
      `INSERT INTO wallet_accounts (user_id, coin_balance, earned_diamonds)
       VALUES ($1, 100, 100), ($2, 50, 50)`,
      [userA, userB],
    );

    // One live room per host
    const roomRes = await testPool.query<{ id: string }>(
      `INSERT INTO rooms (host_user_id, title, category, max_speakers)
       VALUES ($1, $2, 'tech', 10) RETURNING id`,
      [userA, 'Late Night Systems'],
    );
    const roomId = roomRes.rows[0]!.id;

    const roomCheckRes = await testPool.query<{
      is_public: boolean;
      visibility: string;
      language: string | null;
      max_participants: number;
      host_leave_policy: string;
      livekit_room_name: string;
    }>(
      `SELECT is_public, visibility, language, max_participants, host_leave_policy, livekit_room_name
       FROM rooms WHERE id = $1`,
      [roomId],
    );
    expect(roomCheckRes.rows[0]).toMatchObject({
      is_public: true,
      visibility: 'PUBLIC',
      language: null,
      max_participants: 50,
      host_leave_policy: 'transfer',
    });
    expect(roomCheckRes.rows[0]?.livekit_room_name).toMatch(/^vr_/);

    await expect(
      testPool.query(`UPDATE rooms SET max_participants = 2 WHERE id = $1`, [roomId]),
    ).rejects.toMatchObject({ code: '23514' });

    await expect(
      testPool.query(`UPDATE rooms SET language = 'x' WHERE id = $1`, [roomId]),
    ).rejects.toMatchObject({ code: '23514' });

    await expect(
      testPool.query(
        `INSERT INTO rooms (host_user_id, title, category) VALUES ($1, $2, 'general')`,
        [userA, 'Duplicate Live Room'],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    // Seat uniqueness & listener seat check
    await testPool.query(
      `INSERT INTO room_participants (room_id, user_id, role, seat_index, is_muted)
       VALUES ($1, $2, 'host', 0, FALSE)`,
      [roomId, userA],
    );

    await expect(
      testPool.query(
        `INSERT INTO room_participants (room_id, user_id, role, seat_index, is_muted)
         VALUES ($1, $2, 'speaker', 0, TRUE)`,
        [roomId, userB],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    await expect(
      testPool.query(
        `INSERT INTO room_participants (room_id, user_id, role, seat_index, is_muted)
         VALUES ($1, $2, 'listener', 1, TRUE)`,
        [roomId, userB],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    await testPool.query(
      `INSERT INTO room_participants (room_id, user_id, role, seat_index, is_muted)
       VALUES ($1, $2, 'speaker', 1, FALSE)`,
      [roomId, userB],
    );

    // Canonical friendship order & bidirectional pending request uniqueness
    const [low, high] = userA < userB ? [userA, userB] : [userB, userA];
    await expect(
      testPool.query(`INSERT INTO friendships (user_low_id, user_high_id) VALUES ($1, $2)`, [
        high,
        low,
      ]),
    ).rejects.toMatchObject({ code: '23514' });

    await testPool.query(`INSERT INTO friendships (user_low_id, user_high_id) VALUES ($1, $2)`, [
      low,
      high,
    ]);

    await testPool.query(
      `INSERT INTO friend_requests (sender_user_id, receiver_user_id, status)
       VALUES ($1, $2, 'pending')`,
      [userA, userB],
    );
    await expect(
      testPool.query(
        `INSERT INTO friend_requests (sender_user_id, receiver_user_id, status)
         VALUES ($1, $2, 'pending')`,
        [userB, userA],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    // Wallet debit & gift transaction atomicity
    const giftRow = await testPool.query<{ id: string; coin_cost: number }>(
      `SELECT id, coin_cost FROM gifts WHERE name = 'Warm Coffee'`,
    );
    const gift = giftRow.rows[0]!;

    // Insufficient funds fails CHECK (coin_balance >= 0) and rolls back
    await expect(
      withTransaction(testPool, async (client) => {
        await client.query(
          `UPDATE wallet_accounts SET coin_balance = coin_balance - 999 WHERE user_id = $1`,
          [userA],
        );
      }),
    ).rejects.toMatchObject({ code: '23514' });

    // Ledger arithmetic invariant fails chk_wallet_tx_balance_equation and rolls back
    await expect(
      withTransaction(testPool, async (client) => {
        await client.query(
          `INSERT INTO wallet_transactions
            (user_id, entry_type, delta, balance_before, balance_after, description)
           VALUES ($1, 'gift_sent', -10, 100, 99, 'Corrupted balance math')`,
          [userA],
        );
      }),
    ).rejects.toMatchObject({ code: '23514' });

    // Valid atomic gift debit
    await withTransaction(testPool, async (client) => {
      const walletRes = await client.query<{ coin_balance: number }>(
        `SELECT coin_balance FROM wallet_accounts WHERE user_id = $1 FOR UPDATE`,
        [userA],
      );
      const beforeBalance = walletRes.rows[0]!.coin_balance;
      const nextBalance = beforeBalance - gift.coin_cost;
      await client.query(
        `UPDATE wallet_accounts SET coin_balance = $1, earned_diamonds = earned_diamonds - $2, updated_at = now() WHERE user_id = $3`,
        [nextBalance, gift.coin_cost, userA],
      );
      const txRes = await client.query<{ id: string }>(
        `INSERT INTO wallet_transactions
          (user_id, entry_type, delta, balance_before, balance_after, earned_delta, description, reference_id, idempotency_key)
         VALUES ($1, 'gift_sent', $2, $3, $4, $2, $5, $6, $7)
         RETURNING id`,
        [
          userA,
          -gift.coin_cost,
          beforeBalance,
          nextBalance,
          'Sent Warm Coffee',
          roomId,
          'gift-key-1',
        ],
      );
      await client.query(
        `INSERT INTO gift_transactions
          (room_id, sender_user_id, recipient_user_id, gift_id, quantity, unit_coin_cost, total_coin_cost, wallet_transaction_id, idempotency_key)
         VALUES ($1, $2, $3, $4, 1, $5, $5, $6, $7)`,
        [roomId, userA, userB, gift.id, gift.coin_cost, txRes.rows[0]!.id, 'gift-key-1'],
      );
    });

    const afterBal = await testPool.query<{ coin_balance: number }>(
      `SELECT coin_balance FROM wallet_accounts WHERE user_id = $1`,
      [userA],
    );
    expect(afterBal.rows[0]?.coin_balance).toBe(75);

    // Health endpoint readiness check against real migrated Postgres
    expect((await checkDbHealth(testPool)).ok).toBe(true);
    const app = buildApp({
      env: parseEnv({
        NODE_ENV: 'test',
        DATABASE_URL: testDbUrl,
        JWT_ACCESS_SECRET: 'test-access-secret-123456',
        JWT_REFRESH_SECRET: 'test-refresh-secret-123456',
      }),
      checkReadiness: () => checkDbHealth(testPool),
    });
    const readyRes = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(readyRes.statusCode).toBe(200);
    await app.close();
  });

  it('migrates legacy avatar_key values to predefined avatar_id values without losing profiles', async () => {
    if (!adminPool) return;

    const upgradeDbName = `cadence_upgrade_${Date.now()}`;
    await adminPool.query(`CREATE DATABASE ${upgradeDbName}`);
    const upgradePool = new Pool({
      connectionString: `postgresql://postgres:postgres_test_password@127.0.0.1:${TEST_PORT}/${upgradeDbName}`,
    });
    const upgradeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cadence-upgrade-mig-'));

    try {
      const realMigrationsDir = path.resolve(import.meta.dirname, '../src/database/migrations');
      for (const file of [
        '0001_initial_schema.sql',
        '0002_seed_defaults.sql',
        '0003_user_profile_avatars.sql',
      ]) {
        await fs.copyFile(path.join(realMigrationsDir, file), path.join(upgradeDir, file));
      }

      await runMigrations(upgradePool, upgradeDir);

      const legacyCases = [
        { phone: '+919111111101', key: 'indigo', expected: 'avatar_01' },
        { phone: '+919111111102', key: 'forest', expected: 'avatar_02' },
        { phone: '+919111111103', key: 'amber', expected: 'avatar_03' },
        { phone: '+919111111104', key: 'plum', expected: 'avatar_04' },
        { phone: '+919111111105', key: 'slate', expected: 'avatar_05' },
        { phone: '+919111111106', key: 'stone', expected: 'avatar_01' },
      ];

      for (const item of legacyCases) {
        const userRes = await upgradePool.query<{ id: string }>(
          `INSERT INTO users (phone_e164, username, profile_completed)
           VALUES ($1, $2, TRUE) RETURNING id`,
          [item.phone, `legacy_${item.key}`],
        );
        const uid = userRes.rows[0]!.id;
        await upgradePool.query(
          `INSERT INTO user_profiles (user_id, display_name, avatar_key, avatar_object_key)
           VALUES ($1, $2, $3, $4)`,
          [uid, `User ${item.key}`, item.key, `avatars/${uid}/11111111-1111-4111-8111-111111111111.png`],
        );
      }

      await fs.copyFile(
        path.join(realMigrationsDir, '0004_predefined_avatars.sql'),
        path.join(upgradeDir, '0004_predefined_avatars.sql'),
      );
      const upgradeRun = await runMigrations(upgradePool, upgradeDir);
      expect(upgradeRun.applied).toEqual(['0004_predefined_avatars.sql']);

      const migratedRows = await upgradePool.query<{ username: string; avatar_id: string }>(
        `SELECT u.username, up.avatar_id
         FROM users u
         JOIN user_profiles up ON up.user_id = u.id
         ORDER BY u.phone_e164 ASC`,
      );
      expect(migratedRows.rows).toEqual(
        legacyCases.map((item) => ({
          username: `legacy_${item.key}`,
          avatar_id: item.expected,
        })),
      );

      // Continue upgrading existing legacy users through 0011_firebase_auth_migration.sql
      for (const file of [
        '0005_room_discovery_metadata.sql',
        '0006_room_lifecycle.sql',
        '0007_room_status_timestamps_flex.sql',
        '0008_voice_room_full_lifecycle.sql',
        '0009_livekit_opaque_identities.sql',
        '0010_messaging_idempotency_and_limits.sql',
        '0011_firebase_auth_migration.sql',
      ]) {
        await fs.copyFile(path.join(realMigrationsDir, file), path.join(upgradeDir, file));
      }
      const firebaseUpgradeRun = await runMigrations(upgradePool, upgradeDir);
      expect(firebaseUpgradeRun.applied).toContain('0011_firebase_auth_migration.sql');

      const legacyUsersAfterUpgrade = await upgradePool.query<{
        username: string;
        auth_provider: string;
        firebase_uid: string | null;
      }>(
        `SELECT username, auth_provider, firebase_uid
         FROM users
         ORDER BY phone_e164 ASC`,
      );
      expect(legacyUsersAfterUpgrade.rows).toHaveLength(legacyCases.length);
      for (const row of legacyUsersAfterUpgrade.rows) {
        expect(row.auth_provider).toBe('legacy_phone');
        expect(row.firebase_uid).toBeNull();
      }
      // Continue upgrading legacy database + seeded room data through 0016_room_2_0_spaces_and_sessions.sql
      for (const file of [
        '0012_friendship_hardening.sql',
        '0013_wallet_gift_hardening.sql',
        '0014_user_platform_role.sql',
        '0015_room_management_v2.sql',
      ]) {
        await fs.copyFile(path.join(realMigrationsDir, file), path.join(upgradeDir, file));
      }
      await runMigrations(upgradePool, upgradeDir);

      // Seed legacy active & ended rooms with host + speaker + listener + message before 0016 runs
      const legacyUsers = await upgradePool.query<{ id: string }>(
        `SELECT id FROM users ORDER BY phone_e164 ASC LIMIT 3`,
      );
      const u1 = legacyUsers.rows[0]!.id;
      const u2 = legacyUsers.rows[1]!.id;
      const u3 = legacyUsers.rows[2]!.id;

      const legacyLiveRoom = await upgradePool.query<{ id: string }>(
        `INSERT INTO rooms (host_user_id, title, category, status, max_speakers, max_participants, activated_at)
         VALUES ($1, 'Royal Legacy Party', 'gaming', 'live', 4, 30, now())
         RETURNING id`,
        [u1],
      );
      const liveRoomId = legacyLiveRoom.rows[0]!.id;
      await upgradePool.query(
        `INSERT INTO room_participants (room_id, user_id, role, status, seat_index, is_muted)
         VALUES ($1, $2, 'host', 'joined', 0, FALSE),
                ($1, $3, 'speaker', 'joined', 1, FALSE),
                ($1, $4, 'listener', 'joined', NULL, TRUE)`,
        [liveRoomId, u1, u2, u3],
      );
      await upgradePool.query(
        `INSERT INTO room_messages (room_id, sender_user_id, body)
         VALUES ($1, $2, 'Legacy message before 0016')`,
        [liveRoomId, u2],
      );

      await fs.copyFile(
        path.join(realMigrationsDir, '0016_room_2_0_spaces_and_sessions.sql'),
        path.join(upgradeDir, '0016_room_2_0_spaces_and_sessions.sql'),
      );
      const room2UpgradeRun = await runMigrations(upgradePool, upgradeDir);
      expect(room2UpgradeRun.applied).toEqual(['0016_room_2_0_spaces_and_sessions.sql']);

      const migratedSpaceRes = await upgradePool.query<{
        id: string;
        name: string;
        status: string;
        member_count: number;
      }>(
        `SELECT id, name, status, member_count FROM spaces WHERE legacy_room_id = $1`,
        [liveRoomId],
      );
      expect(migratedSpaceRes.rows[0]).toMatchObject({
        name: 'Royal Legacy Party',
        status: 'ACTIVE',
        member_count: 3,
      });
      const migratedSpaceId = migratedSpaceRes.rows[0]!.id;

      const migratedSessionRes = await upgradePool.query<{
        id: string;
        status: string;
        space_id: string;
      }>(
        `SELECT id, status, space_id FROM voice_sessions WHERE legacy_room_id = $1`,
        [liveRoomId],
      );
      expect(migratedSessionRes.rows[0]).toMatchObject({
        space_id: migratedSpaceId,
        status: 'LIVE',
      });
      const migratedSessionId = migratedSessionRes.rows[0]!.id;

      const seatsRes = await upgradePool.query<{ seat_number: number; occupant_user_id: string | null }>(
        `SELECT seat_number, occupant_user_id FROM session_seats WHERE session_id = $1 ORDER BY seat_number ASC`,
        [migratedSessionId],
      );
      expect(seatsRes.rows).toEqual([
        { seat_number: 0, occupant_user_id: u1 },
        { seat_number: 1, occupant_user_id: u2 },
        { seat_number: 2, occupant_user_id: null },
        { seat_number: 3, occupant_user_id: null },
      ]);

      const msgBridgeRes = await upgradePool.query<{ space_id: string; session_id: string }>(
        `SELECT space_id, session_id FROM room_messages WHERE room_id = $1`,
        [liveRoomId],
      );
      expect(msgBridgeRes.rows[0]).toEqual({
        space_id: migratedSpaceId,
        session_id: migratedSessionId,
      });

      // Seed a legacy auth_sessions row at 0017 schema before 0018 -> 0020 run (mirrors production state)
      await fs.copyFile(
        path.join(realMigrationsDir, '0017_room_10_seats_and_speaker_invitations.sql'),
        path.join(upgradeDir, '0017_room_10_seats_and_speaker_invitations.sql'),
      );
      await runMigrations(upgradePool, upgradeDir);

      const legacySessionRes = await upgradePool.query<{ id: string }>(
        `INSERT INTO auth_sessions (user_id, refresh_token_hash, device_label, expires_at)
         VALUES ($1, 'legacy_sha256_hash_for_upgrade_test_0017', 'Pixel 7 Legacy', now() + INTERVAL '20 days')
         RETURNING id`,
        [u1],
      );
      const legacySessionId = legacySessionRes.rows[0]!.id;

      for (const file of [
        '0018_diamond_wallet_rewards_and_purchases.sql',
        '0019_social_platform_transformation.sql',
        '0020_hybrid_auth_and_device_sessions.sql',
        '0021_auth_session_event_types.sql',
      ]) {
        await fs.copyFile(path.join(realMigrationsDir, file), path.join(upgradeDir, file));
      }
      const hybridUpgradeRun = await runMigrations(upgradePool, upgradeDir);
      expect(hybridUpgradeRun.applied).toEqual([
        '0018_diamond_wallet_rewards_and_purchases.sql',
        '0019_social_platform_transformation.sql',
        '0020_hybrid_auth_and_device_sessions.sql',
        '0021_auth_session_event_types.sql',
      ]);

      const upgradedSessionRes = await upgradePool.query<{
        id: string;
        revoked_at: Date | null;
        device_id: string;
        token_family_id: string;
        platform: string;
      }>(
        `SELECT id, revoked_at, device_id, token_family_id, platform
         FROM auth_sessions WHERE id = $1`,
        [legacySessionId],
      );
      expect(upgradedSessionRes.rows[0]).toMatchObject({
        id: legacySessionId,
        revoked_at: null,
        platform: 'unknown',
      });
      expect(upgradedSessionRes.rows[0]!.device_id).toBeTruthy();
      expect(upgradedSessionRes.rows[0]!.token_family_id).toBeTruthy();

      const backfilledRefreshRes = await upgradePool.query<{ token_hash: string; revoked_at: Date | null }>(
        `SELECT token_hash, revoked_at FROM auth_refresh_tokens WHERE session_id = $1`,
        [legacySessionId],
      );
      expect(backfilledRefreshRes.rows).toHaveLength(1);
      expect(backfilledRefreshRes.rows[0]).toMatchObject({
        token_hash: 'legacy_sha256_hash_for_upgrade_test_0017',
        revoked_at: null,
      });

      const userFollowsReg = await upgradePool.query<{ tbl: string | null }>(
        `SELECT to_regclass('public.user_follows')::text AS tbl`,
      );
      expect(userFollowsReg.rows[0]?.tbl).toBe('user_follows');
    } finally {
      await upgradePool.end();
      await adminPool.query(`DROP DATABASE IF EXISTS ${upgradeDbName}`).catch(() => { });
      await fs.rm(upgradeDir, { recursive: true, force: true });
    }
  });
});
