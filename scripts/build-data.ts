import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

interface NamedQuery {
  name: string;
  sql: string;
}

const ROOT_DIR = resolve(import.meta.dir, '..');
const SQL_DIR = join(ROOT_DIR, 'sql');
const BUILD_DIR = join(ROOT_DIR, 'build');
const DB_PATH = join(BUILD_DIR, 'nba_cap.sqlite');
const OUTPUT_DIR = join(ROOT_DIR, 'public', 'data');

function parseNamedQueries(sqlText: string): NamedQuery[] {
  const queries: NamedQuery[] = [];
  const markerRegex = /^--\s*@query:\s*([a-zA-Z0-9_]+)\s*$/gm;
  const matches = [...sqlText.matchAll(markerRegex)];

  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    const name = match[1];
    const startIndex = (match.index ?? 0) + match[0].length;
    const endIndex = i + 1 < matches.length ? (matches[i + 1].index ?? sqlText.length) : sqlText.length;

    const block = sqlText.slice(startIndex, endIndex);
    const cleaned = block
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n')
      .trim();

    if (!cleaned) {
      throw new Error(`Query "${name}" in sql/03_analysis_queries.sql is empty.`);
    }

    const statement = cleaned.endsWith(';') ? cleaned.slice(0, -1).trim() : cleaned;
    queries.push({ name, sql: statement });
  }

  return queries;
}

export function exportDatabaseToJson() {
  mkdirSync(BUILD_DIR, { recursive: true });
  mkdirSync(OUTPUT_DIR, { recursive: true });

  // Always rebuild a fresh SQLite database from version-controlled SQL files.
  rmSync(DB_PATH, { force: true });
  const db = new Database(DB_PATH, { create: true });

  try {
    db.exec('PRAGMA foreign_keys = ON;');

    const schemaSql = readFileSync(join(SQL_DIR, '01_schema.sql'), 'utf8');
    const seedSql = readFileSync(join(SQL_DIR, '02_seed.sql'), 'utf8');
    const liveSyncPath = join(SQL_DIR, '04_live_sync.sql');
    const queriesSql = readFileSync(join(SQL_DIR, '03_analysis_queries.sql'), 'utf8');

    db.exec(schemaSql);
    db.exec(seedSql);
    if (existsSync(liveSyncPath)) {
      const liveSyncSql = readFileSync(liveSyncPath, 'utf8');
      const hasExecutableSql = liveSyncSql
        .split('\n')
        .some((line) => line.trim() !== '' && !line.trimStart().startsWith('--'));
      if (hasExecutableSql) {
        db.exec(liveSyncSql);
      }
    }

    // Execute every named query from /sql/03_analysis_queries.sql.
    const namedQueries = parseNamedQueries(queriesSql);
    if (namedQueries.length === 0) {
      throw new Error('No "-- @query: <name>" blocks found in sql/03_analysis_queries.sql.');
    }

    const queryResults: Record<string, Record<string, unknown>[]> = {};
    for (const q of namedQueries) {
      queryResults[q.name] = db.query(q.sql).all() as Record<string, unknown>[];
    }

    // Integrity assertions
    const counts = {
      cbaSeasons: queryResults.cba_seasons?.length ?? 0,
      taxBrackets: queryResults.tax_brackets?.length ?? 0,
      apronRestrictions: queryResults.apron_restrictions?.length ?? 0,
      teams: queryResults.teams?.length ?? 0,
      playersAndContracts: queryResults.roster_contracts?.length ?? 0,
      freeAgents: queryResults.free_agents?.length ?? 0,
      transactions: queryResults.transactions?.length ?? 0
    };

    if (counts.teams !== 30) {
      throw new Error(`Expected 30 NBA teams in SQLite export, found ${counts.teams}.`);
    }
    if (counts.cbaSeasons === 0 || counts.taxBrackets === 0 || counts.playersAndContracts === 0) {
      throw new Error(`Incomplete SQLite export counts: ${JSON.stringify(counts)}`);
    }

    // Shape CBA rules by season
    const cbaRulesBySeason: Record<string, Record<string, unknown>> = {};
    for (const row of queryResults.cba_seasons) {
      cbaRulesBySeason[String(row.season)] = row;
    }

    // Shape tax brackets (null max -> null in JSON, mapped to Infinity on client)
    const taxBrackets = queryResults.tax_brackets.map((b) => ({
      min: Number(b.min),
      max: b.max === null || b.max === undefined ? null : Number(b.max),
      standardRate: Number(b.standardRate),
      repeaterRate: Number(b.repeaterRate)
    }));

    // Shape apron restrictions
    const apronRestrictions = {
      firstApron: queryResults.apron_restrictions
        .filter((r) => r.apronLevel === 'firstApron')
        .map((r) => String(r.ruleText)),
      secondApron: queryResults.apron_restrictions
        .filter((r) => r.apronLevel === 'secondApron')
        .map((r) => String(r.ruleText))
    };

    // Group joined player + contract rows by teamId
    const rostersByTeam = new Map<string, Record<string, unknown>[]>();
    for (const row of queryResults.roster_contracts) {
      const teamId = String(row.teamId);
      const list = rostersByTeam.get(teamId) ?? [];
      list.push({
        id: row.id,
        name: row.name,
        jerseyNumber: row.jerseyNumber,
        position: row.position,
        age: Number(row.age),
        experienceYears: Number(row.experienceYears),
        tier: row.tier,
        estimatedMarketValue: Number(row.estimatedMarketValue),
        notes: row.notes ?? undefined,
        externalId: row.externalId ?? undefined,
        lastSyncedAt: row.lastSyncedAt ?? undefined,
        contract: {
          currentSalary: Number(row.currentSalary),
          nextSalary: row.nextSalary === null || row.nextSalary === undefined ? undefined : Number(row.nextSalary),
          yearsRemaining: Number(row.yearsRemaining),
          guaranteedAmount: Number(row.guaranteedAmount),
          contractType: row.contractType,
          optionType: row.optionType,
          isExpiring: Boolean(row.isExpiring),
          notes: row.contractNotes ?? undefined,
          dataSource: row.dataSource ?? 'seeded_baseline',
          lastUpdatedAt: row.lastUpdatedAt ?? undefined
        }
      });
      rostersByTeam.set(teamId, list);
    }

    const teams = queryResults.teams.map((t) => ({
      id: String(t.id),
      name: String(t.name),
      city: String(t.city),
      abbreviation: String(t.abbreviation),
      conference: t.conference,
      division: t.division,
      primaryColor: String(t.primaryColor),
      secondaryColor: String(t.secondaryColor),
      isRepeaterTaxpayer: Boolean(t.isRepeaterTaxpayer),
      roster: rostersByTeam.get(String(t.id)) ?? []
    }));

    // Shape team financial summaries grouped by season
    const teamSummariesBySeason: Record<string, Record<string, unknown>[]> = {};
    for (const row of queryResults.team_financial_summaries) {
      const season = String(row.season);
      const list = teamSummariesBySeason[season] ?? [];
      list.push({
        ...row,
        isRepeaterTaxpayer: Boolean(row.isRepeaterTaxpayer)
      });
      teamSummariesBySeason[season] = list;
    }

    // Shape team financial deltas grouped by season
    const financialDeltasBySeason: Record<string, Record<string, unknown>[]> = {};
    for (const row of queryResults.team_financial_deltas ?? []) {
      const season = String(row.season);
      const list = financialDeltasBySeason[season] ?? [];
      list.push(row);
      financialDeltasBySeason[season] = list;
    }

    const syncRuns = (queryResults.sync_runs ?? []).map((r) => ({
      ...r,
      teamsUpdated: Number(r.teamsUpdated ?? 0),
      playersAdded: Number(r.playersAdded ?? 0),
      playersWaived: Number(r.playersWaived ?? 0),
      playersTraded: Number(r.playersTraded ?? 0),
      contractsUpdated: Number(r.contractsUpdated ?? 0),
      transactionsSeen: Number(r.transactionsSeen ?? 0),
      warnings: String(r.warnings ?? '')
    }));

    const latestSync = syncRuns[0] ?? null;

    // Provenance counts across contracts
    const provenanceCounts = {
      verifiedApi: 0,
      seededBaseline: 0,
      estimatedCba: 0
    };
    for (const row of queryResults.roster_contracts) {
      const src = String(row.dataSource ?? 'seeded_baseline');
      if (src === 'verified_api') provenanceCounts.verifiedApi++;
      else if (src === 'estimated_cba') provenanceCounts.estimatedCba++;
      else provenanceCounts.seededBaseline++;
    }

    const generatedAt = new Date().toISOString();

    const dashboardPayload = {
      meta: {
        source:
          'SQLite (bun:sqlite) via /sql/01_schema.sql, /sql/02_seed.sql, /sql/04_live_sync.sql & /sql/03_analysis_queries.sql',
        generatedAt,
        counts,
        queryCount: namedQueries.length,
        provenanceCounts,
        latestSync
      },
      cbaRulesBySeason,
      taxBrackets,
      apronRestrictions,
      teams,
      freeAgents: queryResults.free_agents,
      syncRuns,
      transactions: (queryResults.transactions ?? []).map((tr) => ({
        ...tr,
        salaryImpact: Number(tr.salaryImpact ?? 0)
      })),
      insights: {
        leagueTierAverages: queryResults.league_tier_averages,
        expiringContractCohorts: queryResults.expiring_contract_cohorts,
        positionalSpendDistribution: queryResults.positional_spend_distribution,
        repeaterTaxExposure: queryResults.repeater_tax_exposure.map((r) => ({
          ...r,
          isRepeaterTaxpayer: Boolean(r.isRepeaterTaxpayer)
        })),
        topValueSteals: queryResults.top_value_steals,
        topCapAnchors: queryResults.top_cap_anchors,
        teamSummariesBySeason,
        financialDeltasBySeason
      }
    };

    const dashboardPath = join(OUTPUT_DIR, 'dashboard.json');
    const analysisPath = join(OUTPUT_DIR, 'analysis.json');

    writeFileSync(dashboardPath, JSON.stringify(dashboardPayload, null, 2) + '\n', 'utf8');
    writeFileSync(
      analysisPath,
      JSON.stringify(
        {
          meta: dashboardPayload.meta,
          queries: queryResults
        },
        null,
        2
      ) + '\n',
      'utf8'
    );

    console.log(
      `SQLite build complete -> ${counts.teams} teams, ${counts.playersAndContracts} players/contracts, ${counts.freeAgents} free agents, ${counts.transactions} transactions, ${namedQueries.length} SQL queries exported to public/data/`
    );
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  exportDatabaseToJson();
}
