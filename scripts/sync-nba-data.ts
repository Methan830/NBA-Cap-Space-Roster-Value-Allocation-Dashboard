import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exportDatabaseToJson } from './build-data';

const ROOT_DIR = resolve(import.meta.dir, '..');
const SQL_DIR = join(ROOT_DIR, 'sql');
const BUILD_DIR = join(ROOT_DIR, 'build');
const TEMP_DB_PATH = join(BUILD_DIR, 'nba_cap_sync_tmp.sqlite');
const LIVE_SYNC_SQL_PATH = join(SQL_DIR, '04_live_sync.sql');

const ESPN_TEAMS_URL = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams?limit=40';
const ESPN_ROSTER_URL = (espnTeamId: string) =>
  `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${espnTeamId}?enable=roster`;
const ESPN_TRANSACTIONS_URL = (seasonYear?: number) =>
  seasonYear
    ? `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/transactions?season=${seasonYear}&limit=100`
    : `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/transactions?limit=100`;

const BDL_BASE_URL = 'https://api.balldontlie.io/nba/v1';

// ESPN uses a few non-standard NBA abbreviations compared to Basketball-Reference / SQLite seed.
const ESPN_ABBR_MAP: Record<string, string> = {
  GS: 'GSW',
  NY: 'NYK',
  NO: 'NOP',
  SA: 'SAS',
  UTAH: 'UTA',
  WSH: 'WAS',
  PHO: 'PHX',
  BKN: 'BKN',
  BRK: 'BKN'
};

type Position = 'PG' | 'SG' | 'SF' | 'PF' | 'C' | 'G' | 'F';
type RosterTier = 'Star' | 'Starter' | 'Rotation' | 'Developmental';
type TxType = 'trade' | 'signing' | 'waiver' | 'contract_update';

interface TeamRow {
  id: string;
  abbreviation: string;
  city: string;
  name: string;
  is_repeater_taxpayer: number;
}

interface ExistingPlayerRow {
  id: string;
  team_id: string;
  name: string;
  jersey_number: string;
  position: Position;
  age: number;
  experience_years: number;
  tier: RosterTier;
  estimated_market_value: number;
  notes: string | null;
  sort_order: number;
  external_id: string | null;
  last_synced_at: string | null;
  current_salary: number;
  next_salary: number | null;
  years_remaining: number;
  guaranteed_amount: number;
  contract_type: string;
  option_type: string;
  is_expiring: number;
  contract_notes: string | null;
  data_source: 'verified_api' | 'seeded_baseline' | 'estimated_cba';
  last_updated_at: string | null;
}

interface NormalizedAthlete {
  externalId: string;
  name: string;
  jerseyNumber: string;
  position: Position;
  age: number;
  experienceYears: number;
  isTwoWayHint: boolean;
}

interface BdlContract {
  playerName: string;
  teamAbbr: string;
  currentSalary: number;
  nextSalary: number | null;
  yearsRemaining: number;
  guaranteedAmount: number;
}

function normalizeAbbr(raw: string): string {
  const upper = raw.trim().toUpperCase();
  return ESPN_ABBR_MAP[upper] ?? upper;
}

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizePosition(raw?: string): Position {
  const p = (raw ?? '').trim().toUpperCase();
  if (p === 'PG' || p === 'SG' || p === 'SF' || p === 'PF' || p === 'C' || p === 'G' || p === 'F') {
    return p;
  }
  if (p.includes('PG')) return 'PG';
  if (p.includes('SG')) return 'SG';
  if (p.includes('SF')) return 'SF';
  if (p.includes('PF')) return 'PF';
  if (p.includes('C')) return 'C';
  if (p.includes('G')) return 'G';
  return 'F';
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function inferTier(salary: number): RosterTier {
  if (salary >= 35_000_000) return 'Star';
  if (salary >= 15_000_000) return 'Starter';
  if (salary >= 5_000_000) return 'Rotation';
  return 'Developmental';
}

function sqlVal(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') {
    return Number.isFinite(v) ? String(v) : '0';
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  const s = String(v).replace(/'/g, "''");
  return `'${s}'`;
}

function hashId(prefix: string, input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}-${(h >>> 0).toString(36)}`;
}

async function fetchJsonWithRetry<T>(
  url: string,
  options: RequestInit = {},
  retries = 2,
  timeoutMs = 12000
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'nba-cap-terminal-sync/1.0',
          ...(options.headers ?? {})
        }
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  async function next() {
    while (index < items.length) {
      const i = index++;
      results[i] = await worker(items[i]);
    }
  }
  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

function classifyTransaction(text: string): TxType {
  const lower = text.toLowerCase();
  if (lower.includes('trade') || lower.includes('acquired')) return 'trade';
  if (lower.includes('waiv') || lower.includes('cut') || lower.includes('released') || lower.includes('buyout')) {
    return 'waiver';
  }
  if (lower.includes('extension') || lower.includes('restructur') || lower.includes('option')) {
    return 'contract_update';
  }
  return 'signing';
}

function extractPlayerFromDescription(text: string): string {
  // ESPN descriptions commonly start with: "Signed G John Doe to a ..." or "Waived F Jane Smith."
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const match = cleaned.match(
    /^(?:Signed|Waived|Released|Claimed|Re-signed|Converted|Traded|Acquired|Exercised|Declined|Extended)\s+(?:(?:guard|forward|center|PG|SG|SF|PF|C|G|F)\s+)?([A-Z][a-zA-Z'’.-]+(?:\s+[A-Z][a-zA-Z'’.-]+){1,2})/
  );
  return match?.[1]?.trim().replace(/[.,]+$/, '') ?? 'League Move';
}

function estimateMinimumSalary(experienceYears: number, _baseMinSalary: number, isTwoWay: boolean): number {
  if (isTwoWay) return 0; // Two-way deals do not count against the NBA salary cap.
  if (experienceYears <= 0) return 1_272_870; // 1st-year rookie minimum baseline
  // League-reimbursed 2-year veteran minimum cap hit baseline (~$2.09M–$2.30M)
  return 2_087_519;
}

function calculateTaxBill(
  activePayroll: number,
  taxLine: number,
  isRepeater: boolean,
  brackets: { min_excess: number; max_excess: number | null; standard_rate: number; repeater_rate: number }[]
): number {
  const overage = activePayroll - taxLine;
  if (overage <= 0) return 0;
  let total = 0;
  for (const b of brackets) {
    if (overage <= b.min_excess) break;
    const upper = b.max_excess === null ? Infinity : b.max_excess;
    const taxable = Math.min(overage, upper) - b.min_excess;
    if (taxable > 0) {
      total += taxable * (isRepeater ? b.repeater_rate : b.standard_rate);
    }
  }
  return Math.round(total);
}

async function fetchEspnRosters(
  teamByAbbr: Map<string, TeamRow>,
  warnings: string[]
): Promise<{
  rostersByTeamId: Map<string, NormalizedAthlete[]>;
  fetchedTeamIds: Set<string>;
  espnIdToTeamId: Map<string, string>;
}> {
  const teamsPayload = await fetchJsonWithRetry<{
    sports?: Array<{ leagues?: Array<{ teams?: Array<{ team?: { id?: string; abbreviation?: string } }> }> }>;
  }>(ESPN_TEAMS_URL);

  const rawTeams = teamsPayload.sports?.[0]?.leagues?.[0]?.teams ?? [];
  const matched: Array<{ espnId: string; team: TeamRow }> = [];
  const espnIdToTeamId = new Map<string, string>();

  for (const entry of rawTeams) {
    const t = entry.team;
    if (!t?.id || !t.abbreviation) continue;
    const abbr = normalizeAbbr(t.abbreviation);
    const localTeam = teamByAbbr.get(abbr);
    if (localTeam) {
      matched.push({ espnId: String(t.id), team: localTeam });
      espnIdToTeamId.set(String(t.id), localTeam.id);
    }
  }

  if (matched.length < 30) {
    throw new Error(`ESPN teams endpoint returned only ${matched.length}/30 matched NBA franchises.`);
  }

  const rostersByTeamId = new Map<string, NormalizedAthlete[]>();
  const fetchedTeamIds = new Set<string>();

  await runWithConcurrency(matched, 5, async ({ espnId, team }) => {
    try {
      const payload = await fetchJsonWithRetry<{
        team?: {
          athletes?: Array<{
            id?: string | number;
            fullName?: string;
            displayName?: string;
            jersey?: string;
            age?: number;
            experience?: { years?: number };
            position?: { abbreviation?: string };
            contract?: { salary?: number };
            status?: { name?: string };
            links?: Array<{ text?: string }>;
          }>;
        };
      }>(ESPN_ROSTER_URL(espnId));

      const rawAthletes = payload.team?.athletes ?? [];
      if (rawAthletes.length < 8) {
        warnings.push(`Skipped ${team.abbreviation}: ESPN roster returned only ${rawAthletes.length} players.`);
        return;
      }

      const normalized: NormalizedAthlete[] = rawAthletes
        .filter((a) => Boolean(a.fullName || a.displayName))
        .map((a) => ({
          externalId: `espn:${String(a.id ?? hashId('p', `${team.id}-${a.fullName ?? a.displayName}`))}`,
          name: String(a.fullName ?? a.displayName).trim(),
          jerseyNumber: String(a.jersey ?? '0').trim() || '0',
          position: normalizePosition(a.position?.abbreviation),
          age: clampInt(a.age, 18, 50, 25),
          experienceYears: clampInt(a.experience?.years, 0, 25, 1),
          isTwoWayHint: String(a.status?.name ?? '').toLowerCase().includes('two-way')
        }));

      rostersByTeamId.set(team.id, normalized);
      fetchedTeamIds.add(team.id);
    } catch (err) {
      warnings.push(
        `Failed to fetch ESPN roster for ${team.abbreviation}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  });

  const totalAthletes = [...rostersByTeamId.values()].reduce((sum, list) => sum + list.length, 0);
  if (fetchedTeamIds.size < 25 || totalAthletes < 300) {
    throw new Error(
      `ESPN roster safety gate failed: ${fetchedTeamIds.size}/30 teams fetched, ${totalAthletes} total players.`
    );
  }

  return { rostersByTeamId, fetchedTeamIds, espnIdToTeamId };
}

async function fetchEspnTransactions(
  seasonYear: number,
  teamByAbbr: Map<string, TeamRow>,
  espnIdToTeamId: Map<string, string>,
  warnings: string[]
): Promise<
  Array<{
    id: string;
    occurred_at: string;
    type: TxType;
    player_name: string;
    from_team_id: string | null;
    to_team_id: string | null;
    salary_impact: number;
    summary: string;
    source: string;
  }>
> {
  try {
    let payload: {
      transactions?: Array<{
        id?: string;
        date?: string;
        description?: string;
        team?: { id?: string; abbreviation?: string };
      }>;
    };

    try {
      payload = await fetchJsonWithRetry(ESPN_TRANSACTIONS_URL(seasonYear), {}, 1, 10000);
      if (!payload.transactions?.length) {
        payload = await fetchJsonWithRetry(ESPN_TRANSACTIONS_URL(), {}, 1, 10000);
      }
    } catch {
      payload = await fetchJsonWithRetry(ESPN_TRANSACTIONS_URL(), {}, 1, 10000);
    }

    const items = payload.transactions ?? [];
    return items
      .filter((tx) => Boolean(tx.description))
      .slice(0, 80)
      .map((tx) => {
        const desc = String(tx.description).replace(/\s+/g, ' ').trim();
        const type = classifyTransaction(desc);
        const occurredAt = tx.date ? new Date(tx.date).toISOString() : new Date().toISOString();
        const rawTeamId = tx.team?.id ? espnIdToTeamId.get(String(tx.team.id)) : undefined;
        const abbrTeamId = tx.team?.abbreviation ? teamByAbbr.get(normalizeAbbr(tx.team.abbreviation))?.id : undefined;
        const teamId = rawTeamId ?? abbrTeamId ?? null;

        return {
          id: hashId('espn-tx', `${tx.id ?? ''}|${occurredAt.slice(0, 10)}|${desc}`),
          occurred_at: occurredAt,
          type,
          player_name: extractPlayerFromDescription(desc),
          from_team_id: type === 'waiver' ? teamId : null,
          to_team_id: type === 'waiver' ? null : teamId,
          salary_impact: 0,
          summary: desc.slice(0, 260),
          source: 'espn_public_api'
        };
      });
  } catch (err) {
    warnings.push(`ESPN transactions feed unavailable: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

async function fetchBallDontLieContracts(
  apiKey: string,
  seasonStartYear: number,
  teamByAbbr: Map<string, TeamRow>,
  warnings: string[]
): Promise<Map<string, BdlContract>> {
  const byNormalizedName = new Map<string, BdlContract>();
  const headers = { Authorization: apiKey };

  try {
    const teamsRes = await fetchJsonWithRetry<{ data?: Array<{ id: number; abbreviation: string }> }>(
      `${BDL_BASE_URL}/teams`,
      { headers },
      1,
      10000
    );
    const bdlTeams = (teamsRes.data ?? []).filter((t) => teamByAbbr.has(normalizeAbbr(t.abbreviation)));

    await runWithConcurrency(bdlTeams, 4, async (bdlTeam) => {
      try {
        const res = await fetchJsonWithRetry<{
          data?: Array<{
            player?: { first_name?: string; last_name?: string };
            season?: number;
            cap_hit?: number;
            base_salary?: number;
            total_value?: number;
            years_remaining?: number;
            guaranteed_amount?: number;
          }>;
        }>(`${BDL_BASE_URL}/contracts/teams?team_id=${bdlTeam.id}&season=${seasonStartYear}`, { headers }, 1, 10000);

        const abbr = normalizeAbbr(bdlTeam.abbreviation);
        for (const row of res.data ?? []) {
          const fullName = `${row.player?.first_name ?? ''} ${row.player?.last_name ?? ''}`.trim();
          const salary = clampInt(row.cap_hit ?? row.base_salary, 0, 120_000_000, 0);
          if (!fullName || salary <= 0) continue;
          const yearsRemaining = clampInt(row.years_remaining, 1, 6, 1);
          const guaranteed = clampInt(row.guaranteed_amount ?? salary * yearsRemaining, salary, 450_000_000, salary);

          byNormalizedName.set(normalizeName(fullName), {
            playerName: fullName,
            teamAbbr: abbr,
            currentSalary: salary,
            nextSalary: yearsRemaining > 1 ? Math.round(salary * 1.05) : null,
            yearsRemaining,
            guaranteedAmount: guaranteed
          });
        }
      } catch (err) {
        warnings.push(
          `BallDontLie contracts unavailable for ${bdlTeam.abbreviation}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    });
  } catch (err) {
    warnings.push(
      `BallDontLie contracts API skipped (${err instanceof Error ? err.message : String(err)}). Preserving existing salaries.`
    );
  }

  return byNormalizedName;
}

function generateLiveSyncSql(db: Database, syncTimestamp: string): string {
  const lines: string[] = [
    '-- =============================================================================',
    '-- Live External NBA Sync Snapshot Overlay',
    `-- Generated by scripts/sync-nba-data.ts at ${syncTimestamp}`,
    '-- Loaded automatically after /sql/02_seed.sql during build-data.ts.',
    '-- =============================================================================',
    '',
    'PRAGMA foreign_keys = OFF;',
    'BEGIN TRANSACTION;',
    '',
    '-- Replace active roster & contract rows with reconciled live state',
    'DELETE FROM contracts;',
    'DELETE FROM players;',
    'DELETE FROM transactions;',
    'DELETE FROM team_financial_snapshots;',
    'DELETE FROM sync_runs;',
    ''
  ];

  const players = db.query('SELECT * FROM players ORDER BY team_id ASC, sort_order ASC, id ASC').all() as Record<
    string,
    unknown
  >[];
  lines.push(`-- Players (${players.length})`);
  for (const p of players) {
    lines.push(
      `INSERT INTO players (id, team_id, name, jersey_number, position, age, experience_years, tier, estimated_market_value, notes, sort_order, external_id, last_synced_at) VALUES (${sqlVal(
        p.id
      )}, ${sqlVal(p.team_id)}, ${sqlVal(p.name)}, ${sqlVal(p.jersey_number)}, ${sqlVal(p.position)}, ${sqlVal(
        p.age
      )}, ${sqlVal(p.experience_years)}, ${sqlVal(p.tier)}, ${sqlVal(p.estimated_market_value)}, ${sqlVal(
        p.notes
      )}, ${sqlVal(p.sort_order)}, ${sqlVal(p.external_id)}, ${sqlVal(p.last_synced_at)});`
    );
  }
  lines.push('');

  const contracts = db.query('SELECT * FROM contracts ORDER BY player_id ASC').all() as Record<string, unknown>[];
  lines.push(`-- Contracts (${contracts.length})`);
  for (const c of contracts) {
    lines.push(
      `INSERT INTO contracts (player_id, current_salary, next_salary, years_remaining, guaranteed_amount, contract_type, option_type, is_expiring, notes, data_source, last_updated_at) VALUES (${sqlVal(
        c.player_id
      )}, ${sqlVal(c.current_salary)}, ${sqlVal(c.next_salary)}, ${sqlVal(c.years_remaining)}, ${sqlVal(
        c.guaranteed_amount
      )}, ${sqlVal(c.contract_type)}, ${sqlVal(c.option_type)}, ${sqlVal(c.is_expiring)}, ${sqlVal(c.notes)}, ${sqlVal(
        c.data_source
      )}, ${sqlVal(c.last_updated_at)});`
    );
  }
  lines.push('');

  const syncRuns = db.query('SELECT * FROM sync_runs ORDER BY synced_at DESC LIMIT 10').all() as Record<
    string,
    unknown
  >[];
  lines.push(`-- Sync Runs (${syncRuns.length})`);
  for (const r of syncRuns) {
    lines.push(
      `INSERT INTO sync_runs (id, synced_at, mode, roster_source, contract_source, season, teams_updated, players_added, players_waived, players_traded, contracts_updated, transactions_seen, warnings) VALUES (${sqlVal(
        r.id
      )}, ${sqlVal(r.synced_at)}, ${sqlVal(r.mode)}, ${sqlVal(r.roster_source)}, ${sqlVal(r.contract_source)}, ${sqlVal(
        r.season
      )}, ${sqlVal(r.teams_updated)}, ${sqlVal(r.players_added)}, ${sqlVal(r.players_waived)}, ${sqlVal(
        r.players_traded
      )}, ${sqlVal(r.contracts_updated)}, ${sqlVal(r.transactions_seen)}, ${sqlVal(r.warnings)});`
    );
  }
  lines.push('');

  const transactions = db
    .query(
      `SELECT * FROM (
        SELECT * FROM transactions WHERE source IN ('espn_public_api', 'balldontlie_api')
        ORDER BY occurred_at DESC, id ASC LIMIT 90
      )
      UNION ALL
      SELECT * FROM (
        SELECT * FROM transactions WHERE source = 'roster_diff'
        ORDER BY occurred_at DESC,
          CASE type WHEN 'trade' THEN 1 WHEN 'contract_update' THEN 2 WHEN 'waiver' THEN 3 ELSE 4 END ASC,
          id ASC
        LIMIT 60
      )`
    )
    .all() as Record<string, unknown>[];
  lines.push(`-- Transactions (${transactions.length})`);
  for (const tr of transactions) {
    lines.push(
      `INSERT INTO transactions (id, occurred_at, type, player_name, from_team_id, to_team_id, salary_impact, summary, source) VALUES (${sqlVal(
        tr.id
      )}, ${sqlVal(tr.occurred_at)}, ${sqlVal(tr.type)}, ${sqlVal(tr.player_name)}, ${sqlVal(
        tr.from_team_id
      )}, ${sqlVal(tr.to_team_id)}, ${sqlVal(tr.salary_impact)}, ${sqlVal(tr.summary)}, ${sqlVal(tr.source)});`
    );
  }
  lines.push('');

  // Keep only the latest 2 snapshots per (season, team_id) to keep Git diffs compact.
  const snapshots = db
    .query(
      `WITH ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY season, team_id ORDER BY snapshot_date DESC, sync_id DESC) AS rn
        FROM team_financial_snapshots
      )
      SELECT sync_id, snapshot_date, season, team_id, roster_count, active_payroll, cap_space, luxury_tax_bill, apron_status
      FROM ranked WHERE rn <= 2
      ORDER BY season ASC, team_id ASC, snapshot_date DESC`
    )
    .all() as Record<string, unknown>[];
  lines.push(`-- Team Financial Snapshots (${snapshots.length})`);
  for (const s of snapshots) {
    lines.push(
      `INSERT INTO team_financial_snapshots (sync_id, snapshot_date, season, team_id, roster_count, active_payroll, cap_space, luxury_tax_bill, apron_status) VALUES (${sqlVal(
        s.sync_id
      )}, ${sqlVal(s.snapshot_date)}, ${sqlVal(s.season)}, ${sqlVal(s.team_id)}, ${sqlVal(
        s.roster_count
      )}, ${sqlVal(s.active_payroll)}, ${sqlVal(s.cap_space)}, ${sqlVal(s.luxury_tax_bill)}, ${sqlVal(
        s.apron_status
      )});`
    );
  }

  lines.push('', 'COMMIT;', 'PRAGMA foreign_keys = ON;', '');
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const seasonArg = args.find((a) => a.startsWith('--season='))?.split('=')[1];
  const season = seasonArg ?? process.env.SYNC_SEASON ?? '2026-27';
  const seasonStartYear = clampInt(season.slice(0, 4), 2024, 2030, 2026);
  const espnSeasonYear = seasonStartYear + 1;
  const nowIso = new Date().toISOString();
  const snapshotDate = nowIso.slice(0, 10);
  const syncId = hashId('sync', nowIso);
  const bdlApiKey = process.env.BALLDONTLIE_API_KEY?.trim() ?? '';
  const warnings: string[] = [];

  mkdirSync(BUILD_DIR, { recursive: true });
  rmSync(TEMP_DB_PATH, { force: true });
  const db = new Database(TEMP_DB_PATH, { create: true });

  try {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(readFileSync(join(SQL_DIR, '01_schema.sql'), 'utf8'));
    db.exec(readFileSync(join(SQL_DIR, '02_seed.sql'), 'utf8'));
    if (existsSync(LIVE_SYNC_SQL_PATH)) {
      const liveSyncSql = readFileSync(LIVE_SYNC_SQL_PATH, 'utf8');
      const hasExecutableSql = liveSyncSql
        .split('\n')
        .some((line) => line.trim() !== '' && !line.trimStart().startsWith('--'));
      if (hasExecutableSql) {
        db.exec(liveSyncSql);
      }
    }

    const teams = db.query('SELECT id, abbreviation, city, name, is_repeater_taxpayer FROM teams').all() as TeamRow[];
    const teamByAbbr = new Map<string, TeamRow>();
    const teamById = new Map<string, TeamRow>();
    for (const t of teams) {
      teamByAbbr.set(t.abbreviation.toUpperCase(), t);
      teamById.set(t.id, t);
    }

    const seasonRules = db
      .query('SELECT season, salary_cap, luxury_tax, first_apron, second_apron, minimum_salary FROM cba_seasons')
      .all() as {
      season: string;
      salary_cap: number;
      luxury_tax: number;
      first_apron: number;
      second_apron: number;
      minimum_salary: number;
    }[];
    const activeRules = seasonRules.find((s) => s.season === season) ?? seasonRules[0];
    const taxBrackets = db
      .query('SELECT min_excess, max_excess, standard_rate, repeater_rate FROM tax_brackets ORDER BY bracket_order ASC')
      .all() as { min_excess: number; max_excess: number | null; standard_rate: number; repeater_rate: number }[];

    console.log(
      `Starting live NBA sync (season=${season}, mode=${dryRun ? 'dry-run' : 'write'}, contractKey=${
        bdlApiKey ? 'present' : 'absent'
      })...`
    );

    // 1. Fetch ESPN live rosters (required) & transactions (best effort)
    const { rostersByTeamId, fetchedTeamIds, espnIdToTeamId } = await fetchEspnRosters(teamByAbbr, warnings);
    const espnTransactions = await fetchEspnTransactions(espnSeasonYear, teamByAbbr, espnIdToTeamId, warnings);

    // 2. Optionally fetch BallDontLie multi-year contracts if secret key is configured
    const bdlContracts = bdlApiKey
      ? await fetchBallDontLieContracts(bdlApiKey, seasonStartYear, teamByAbbr, warnings)
      : new Map<string, BdlContract>();

    const syncMode = bdlContracts.size > 0 ? 'rosters_and_contracts' : 'rosters_only';

    // 3. Index existing players for trade / retained / waiver matching
    const existingRows = db
      .query(
        `SELECT
          p.id, p.team_id, p.name, p.jersey_number, p.position, p.age, p.experience_years,
          p.tier, p.estimated_market_value, p.notes, p.sort_order, p.external_id, p.last_synced_at,
          c.current_salary, c.next_salary, c.years_remaining, c.guaranteed_amount,
          c.contract_type, c.option_type, c.is_expiring, c.notes AS contract_notes,
          c.data_source, c.last_updated_at
        FROM players p
        JOIN contracts c ON c.player_id = p.id`
      )
      .all() as ExistingPlayerRow[];

    const existingByExternalId = new Map<string, ExistingPlayerRow>();
    const existingByName = new Map<string, ExistingPlayerRow>();
    for (const row of existingRows) {
      if (row.external_id) existingByExternalId.set(row.external_id, row);
      existingByName.set(normalizeName(row.name), row);
    }

    const matchedExistingIds = new Set<string>();
    const diffTransactions: Array<{
      id: string;
      occurred_at: string;
      type: TxType;
      player_name: string;
      from_team_id: string | null;
      to_team_id: string | null;
      salary_impact: number;
      summary: string;
      source: string;
    }> = [];

    let playersAdded = 0;
    let playersTraded = 0;
    let playersWaived = 0;
    let contractsUpdated = 0;

    // 4. Reconcile inside one atomic transaction
    const upsertPlayerStmt = db.query(`
      INSERT INTO players (
        id, team_id, name, jersey_number, position, age, experience_years,
        tier, estimated_market_value, notes, sort_order, external_id, last_synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        team_id = excluded.team_id,
        name = excluded.name,
        jersey_number = excluded.jersey_number,
        position = excluded.position,
        age = excluded.age,
        experience_years = excluded.experience_years,
        tier = excluded.tier,
        estimated_market_value = excluded.estimated_market_value,
        sort_order = excluded.sort_order,
        external_id = excluded.external_id,
        last_synced_at = excluded.last_synced_at
    `);

    const upsertContractStmt = db.query(`
      INSERT INTO contracts (
        player_id, current_salary, next_salary, years_remaining, guaranteed_amount,
        contract_type, option_type, is_expiring, notes, data_source, last_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(player_id) DO UPDATE SET
        current_salary = excluded.current_salary,
        next_salary = excluded.next_salary,
        years_remaining = excluded.years_remaining,
        guaranteed_amount = excluded.guaranteed_amount,
        contract_type = excluded.contract_type,
        option_type = excluded.option_type,
        is_expiring = excluded.is_expiring,
        notes = excluded.notes,
        data_source = excluded.data_source,
        last_updated_at = excluded.last_updated_at
    `);

    const deletePlayerStmt = db.query('DELETE FROM players WHERE id = ?');

    const insertTxStmt = db.query(`
      INSERT OR IGNORE INTO transactions (
        id, occurred_at, type, player_name, from_team_id, to_team_id, salary_impact, summary, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.exec('BEGIN TRANSACTION;');
    try {
      for (const [teamId, athletes] of rostersByTeamId.entries()) {
        const teamInfo = teamById.get(teamId);
        let sortOrder = 1;

        for (const athlete of athletes) {
          const normName = normalizeName(athlete.name);
          const existing =
            existingByExternalId.get(athlete.externalId) ?? existingByName.get(normName) ?? undefined;
          const bdl = bdlContracts.get(normName);

          if (existing) {
            matchedExistingIds.add(existing.id);

            let currentSalary = existing.current_salary;
            let nextSalary = existing.next_salary;
            let yearsRemaining = existing.years_remaining;
            let guaranteedAmount = existing.guaranteed_amount;
            let isExpiring = existing.is_expiring;
            let dataSource = existing.data_source;
            let lastUpdatedAt = existing.last_updated_at;

            if (bdl && bdl.currentSalary > 0) {
              const salaryDelta = bdl.currentSalary - existing.current_salary;
              if (Math.abs(salaryDelta) >= 250_000) {
                diffTransactions.push({
                  id: hashId('diff-sal', `${snapshotDate}|${existing.id}|${bdl.currentSalary}`),
                  occurred_at: nowIso,
                  type: 'contract_update',
                  player_name: athlete.name,
                  from_team_id: existing.team_id,
                  to_team_id: teamId,
                  salary_impact: salaryDelta,
                  summary: `Contract updated via BallDontLie API: ${athlete.name} salary adjusted to $${(
                    bdl.currentSalary / 1_000_000
                  ).toFixed(2)}M (${bdl.yearsRemaining} yr${bdl.yearsRemaining === 1 ? '' : 's'}).`,
                  source: 'balldontlie_api'
                });
              }
              currentSalary = bdl.currentSalary;
              nextSalary = bdl.nextSalary;
              yearsRemaining = bdl.yearsRemaining;
              guaranteedAmount = bdl.guaranteedAmount;
              isExpiring = bdl.yearsRemaining <= 1 ? 1 : 0;
              dataSource = 'verified_api';
              lastUpdatedAt = nowIso;
              contractsUpdated++;
            }

            if (existing.team_id !== teamId) {
              const fromTeam = teamById.get(existing.team_id);
              playersTraded++;
              diffTransactions.push({
                id: hashId('diff-trd', `${snapshotDate}|${existing.id}|${existing.team_id}|${teamId}`),
                occurred_at: nowIso,
                type: 'trade',
                player_name: athlete.name,
                from_team_id: existing.team_id,
                to_team_id: teamId,
                salary_impact: currentSalary,
                summary: `${athlete.name} moved from ${fromTeam?.abbreviation ?? existing.team_id.toUpperCase()} to ${
                  teamInfo?.abbreviation ?? teamId.toUpperCase()
                } (existing contract terms carried over).`,
                source: 'roster_diff'
              });
            }

            upsertPlayerStmt.run(
              existing.id,
              teamId,
              athlete.name,
              athlete.jerseyNumber,
              athlete.position,
              athlete.age,
              athlete.experienceYears,
              inferTier(currentSalary),
              existing.estimated_market_value,
              existing.notes,
              sortOrder++,
              athlete.externalId,
              nowIso
            );

            upsertContractStmt.run(
              existing.id,
              currentSalary,
              nextSalary,
              yearsRemaining,
              guaranteedAmount,
              existing.contract_type,
              existing.option_type,
              isExpiring,
              existing.contract_notes,
              dataSource,
              lastUpdatedAt
            );
          } else {
            // New player added via live ESPN roster sync
            const playerId = `${teamId}-${hashId('live', athlete.externalId)}`;
            const estimatedSalary =
              bdl?.currentSalary ??
              estimateMinimumSalary(athlete.experienceYears, activeRules.minimum_salary, athlete.isTwoWayHint);
            const yearsRemaining = bdl?.yearsRemaining ?? 1;
            const guaranteedAmount = bdl?.guaranteedAmount ?? estimatedSalary;
            const dataSource = bdl ? 'verified_api' : 'estimated_cba';
            const contractType = bdl
              ? estimatedSalary >= 30_000_000
                ? 'Max'
                : 'Bird Exception'
              : athlete.isTwoWayHint
              ? 'Two-Way'
              : athlete.experienceYears <= 3
              ? 'Rookie Scale'
              : 'Veteran Minimum';
            const optionType = athlete.isTwoWayHint ? 'Two-Way' : yearsRemaining === 1 ? 'Non-Guaranteed' : 'None';

            playersAdded++;
            if (bdl) contractsUpdated++;

            upsertPlayerStmt.run(
              playerId,
              teamId,
              athlete.name,
              athlete.jerseyNumber,
              athlete.position,
              athlete.age,
              athlete.experienceYears,
              inferTier(estimatedSalary),
              Math.round(estimatedSalary * 1.05),
              bdl ? 'Synced from live roster & contract API' : 'Synced from live ESPN roster',
              sortOrder++,
              athlete.externalId,
              nowIso
            );

            upsertContractStmt.run(
              playerId,
              estimatedSalary,
              bdl?.nextSalary ?? null,
              yearsRemaining,
              guaranteedAmount,
              contractType,
              optionType,
              yearsRemaining <= 1 ? 1 : 0,
              bdl
                ? 'Verified multi-year contract from BallDontLie API'
                : 'Estimated using CBA minimum / rookie scale until contract API key is configured',
              dataSource,
              nowIso
            );

            diffTransactions.push({
              id: hashId('diff-sig', `${snapshotDate}|${teamId}|${athlete.externalId}`),
              occurred_at: nowIso,
              type: 'signing',
              player_name: athlete.name,
              from_team_id: null,
              to_team_id: teamId,
              salary_impact: estimatedSalary,
              summary: `${athlete.name} added to ${teamInfo?.abbreviation ?? teamId.toUpperCase()} roster (${
                bdl ? 'verified API salary' : 'CBA estimated salary'
              }: $${(estimatedSalary / 1_000_000).toFixed(2)}M).`,
              source: 'roster_diff'
            });
          }
        }
      }

      // Handle waived / departed players on successfully fetched teams
      for (const existing of existingRows) {
        if (!fetchedTeamIds.has(existing.team_id)) continue;
        if (matchedExistingIds.has(existing.id)) continue;

        const fromTeam = teamById.get(existing.team_id);
        playersWaived++;
        deletePlayerStmt.run(existing.id);
        diffTransactions.push({
          id: hashId('diff-wav', `${snapshotDate}|${existing.id}|${existing.team_id}`),
          occurred_at: nowIso,
          type: 'waiver',
          player_name: existing.name,
          from_team_id: existing.team_id,
          to_team_id: null,
          salary_impact: -existing.current_salary,
          summary: `${existing.name} no longer listed on ${
            fromTeam?.abbreviation ?? existing.team_id.toUpperCase()
          } active roster (removed -$${(existing.current_salary / 1_000_000).toFixed(2)}M cap hit).`,
          source: 'roster_diff'
        });
      }

      // Insert generated roster diff transactions + ESPN public transaction feed
      for (const tx of [...diffTransactions, ...espnTransactions]) {
        insertTxStmt.run(
          tx.id,
          tx.occurred_at,
          tx.type,
          tx.player_name,
          tx.from_team_id,
          tx.to_team_id,
          tx.salary_impact,
          tx.summary,
          tx.source
        );
      }

      // Record sync run summary
      db.query(
        `INSERT INTO sync_runs (
          id, synced_at, mode, roster_source, contract_source, season,
          teams_updated, players_added, players_waived, players_traded,
          contracts_updated, transactions_seen, warnings
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        syncId,
        nowIso,
        syncMode,
        'ESPN Public NBA API',
        bdlContracts.size > 0 ? 'BallDontLie Contracts API' : 'Seeded Baseline + CBA Estimates',
        season,
        fetchedTeamIds.size,
        playersAdded,
        playersWaived,
        playersTraded,
        contractsUpdated,
        espnTransactions.length,
        warnings.join(' | ').slice(0, 500)
      );

      // Compute team financial snapshots across all 4 CBA seasons
      const payrollRows = db
        .query('SELECT team_id, roster_count, active_payroll, is_repeater_taxpayer FROM v_team_payroll_totals')
        .all() as { team_id: string; roster_count: number; active_payroll: number; is_repeater_taxpayer: number }[];

      const insertSnapshotStmt = db.query(`
        INSERT OR REPLACE INTO team_financial_snapshots (
          sync_id, snapshot_date, season, team_id, roster_count,
          active_payroll, cap_space, luxury_tax_bill, apron_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const sRule of seasonRules) {
        for (const pRow of payrollRows) {
          const capSpace = sRule.salary_cap - pRow.active_payroll;
          const taxBill = calculateTaxBill(
            pRow.active_payroll,
            sRule.luxury_tax,
            Boolean(pRow.is_repeater_taxpayer),
            taxBrackets
          );
          const apronStatus =
            pRow.active_payroll <= sRule.salary_cap
              ? 'Under Cap'
              : pRow.active_payroll <= sRule.luxury_tax
              ? 'Over Cap / Below Tax'
              : pRow.active_payroll <= sRule.first_apron
              ? 'In Luxury Tax'
              : pRow.active_payroll <= sRule.second_apron
              ? 'First Apron'
              : 'Second Apron';

          insertSnapshotStmt.run(
            syncId,
            snapshotDate,
            sRule.season,
            pRow.team_id,
            pRow.roster_count,
            pRow.active_payroll,
            capSpace,
            taxBill,
            apronStatus
          );
        }
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    const totalPlayers = (db.query('SELECT COUNT(*) AS cnt FROM players').get() as { cnt: number }).cnt;
    console.log(
      `Reconciled ${fetchedTeamIds.size}/30 teams (${totalPlayers} players): +${playersAdded} added, ${playersTraded} traded, -${playersWaived} removed, ${contractsUpdated} contracts updated, ${espnTransactions.length} ESPN feed moves.`
    );
    if (warnings.length > 0) {
      console.warn(`Warnings (${warnings.length}): ${warnings.join(' | ')}`);
    }

    if (dryRun) {
      console.log('Dry run complete — sql/04_live_sync.sql and public/data/*.json were not modified.');
      return;
    }

    const sqlOverlay = generateLiveSyncSql(db, nowIso);
    writeFileSync(LIVE_SYNC_SQL_PATH, sqlOverlay, 'utf8');
    console.log(`Updated ${LIVE_SYNC_SQL_PATH}`);
  } finally {
    db.close();
    rmSync(TEMP_DB_PATH, { force: true });
  }

  // Rebuild final SQLite DB + export JSON payloads for the React dashboard
  exportDatabaseToJson();
}

main().catch((err) => {
  console.error('Live NBA sync failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
