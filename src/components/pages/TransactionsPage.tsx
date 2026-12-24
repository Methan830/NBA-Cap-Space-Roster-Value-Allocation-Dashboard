import React, { useMemo, useState } from 'react';
import {
  Search,
  RefreshCw,
  ExternalLink,
  ArrowRight
} from 'lucide-react';
import {
  DashboardMeta,
  SeasonYear,
  SyncRunRecord,
  Team,
  TeamFinancialDelta,
  TransactionRecord,
  TransactionType
} from '../../types/nba';
import { formatDeltaCurrency } from '../../utils/capCalculations';
import { RefreshFeedback } from '../../hooks/useDashboardData';

interface TransactionsPageProps {
  teams: Team[];
  transactions: TransactionRecord[];
  syncRuns: SyncRunRecord[];
  financialDeltas: TeamFinancialDelta[];
  meta: DashboardMeta;
  currentSeason: SeasonYear;
  isRefreshing: boolean;
  refreshFeedback: RefreshFeedback;
  onRefresh: () => void;
  onSelectTeam: (teamId: string) => void;
  onNavigateToRoster: () => void;
  githubWorkflowUrl: string | null;
}

const TX_TYPE_LABELS: Record<'all' | TransactionType, string> = {
  all: 'All Moves',
  trade: 'Trades',
  signing: 'Signings',
  waiver: 'Waivers',
  contract_update: 'Contract Updates'
};

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function sourceLabel(source: string): string {
  if (source === 'espn_public_api') return 'ESPN Feed';
  if (source === 'balldontlie_api') return 'BallDontLie API';
  if (source === 'roster_diff') return 'Roster Diff';
  return source;
}

function txTypeClass(type: TransactionType): string {
  switch (type) {
    case 'trade':
      return 'text-sky-400';
    case 'signing':
      return 'text-emerald-400';
    case 'waiver':
      return 'text-rose-400';
    case 'contract_update':
      return 'text-amber-400';
  }
}

export const TransactionsPage: React.FC<TransactionsPageProps> = ({
  teams,
  transactions,
  syncRuns,
  financialDeltas,
  meta,
  currentSeason,
  isRefreshing,
  refreshFeedback,
  onRefresh,
  onSelectTeam,
  onNavigateToRoster,
  githubWorkflowUrl
}) => {
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const latestSync = meta.latestSync ?? syncRuns[0] ?? null;

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return transactions.filter((tx) => {
      if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      if (teamFilter !== 'all' && tx.fromTeamId !== teamFilter && tx.toTeamId !== teamFilter) {
        return false;
      }
      if (q) {
        const hay = `${tx.playerName} ${tx.summary} ${tx.fromTeamAbbreviation ?? ''} ${tx.toTeamAbbreviation ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, typeFilter, teamFilter, searchQuery]);

  const changedDeltas = useMemo(() => {
    return financialDeltas.filter(
      (d) => d.payrollDelta !== 0 || d.taxBillDelta !== 0 || d.rosterCountDelta !== 0
    );
  }, [financialDeltas]);

  const teamNameById = useMemo(() => {
    const m = new Map<string, Team>();
    for (const t of teams) m.set(t.id, t);
    return m;
  }, [teams]);

  const moveCounts = useMemo(() => {
    return {
      trade: transactions.filter((t) => t.type === 'trade').length,
      signing: transactions.filter((t) => t.type === 'signing').length,
      waiver: transactions.filter((t) => t.type === 'waiver').length,
      contract_update: transactions.filter((t) => t.type === 'contract_update').length
    };
  }, [transactions]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-neutral-800">
        <div>
          <h1 className="text-2xl font-bold font-['Outfit'] text-white tracking-tight">
            Transactions & Sync History
          </h1>
          <p className="text-xs text-neutral-400 mt-0.5">
            {latestSync
              ? `Last synced ${formatDateTime(latestSync.syncedAt)} · ${latestSync.rosterSource} · ${latestSync.contractSource}`
              : `No live sync recorded yet · Showing seeded baseline exported ${formatShortDate(meta.generatedAt)}`}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {githubWorkflowUrl && (
            <a
              href={githubWorkflowUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:text-white bg-[#161B22] border border-neutral-700 hover:border-neutral-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>Run Sync on GitHub</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Refreshing...' : 'Refresh Data'}</span>
          </button>
        </div>
      </div>

      {refreshFeedback && (
        <div
          className={`text-xs px-3 py-2 rounded-lg border ${
            refreshFeedback.tone === 'error'
              ? 'bg-rose-950/30 border-rose-800/50 text-rose-300'
              : refreshFeedback.tone === 'success'
              ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-300'
              : 'bg-[#161B22] border-neutral-800 text-neutral-300'
          }`}
        >
          {refreshFeedback.message}
        </div>
      )}

      {/* Sync Summary Strip (Single-level flat row, tabular figures) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 font-mono">
        <div className="bg-[#161B22] border border-neutral-800 rounded-lg p-3.5">
          <span className="text-[11px] font-sans text-neutral-400 block">Tracked Moves</span>
          <span className="text-xl font-bold text-white tabular-nums mt-0.5 block">
            {transactions.length}
          </span>
          <span className="text-[11px] font-sans text-neutral-500 mt-1 block">
            {moveCounts.trade} trades · {moveCounts.signing} signings · {moveCounts.waiver} waivers
          </span>
        </div>

        <div className="bg-[#161B22] border border-neutral-800 rounded-lg p-3.5">
          <span className="text-[11px] font-sans text-neutral-400 block">Live API Contracts</span>
          <span className="text-xl font-bold text-sky-400 tabular-nums mt-0.5 block">
            {meta.provenanceCounts?.verifiedApi ?? 0}
          </span>
          <span className="text-[11px] font-sans text-neutral-500 mt-1 block">
            {meta.provenanceCounts?.seededBaseline ?? 0} baseline · {meta.provenanceCounts?.estimatedCba ?? 0} estimated
          </span>
        </div>

        <div className="bg-[#161B22] border border-neutral-800 rounded-lg p-3.5">
          <span className="text-[11px] font-sans text-neutral-400 block">Latest Run Diff</span>
          <span className="text-xl font-bold text-white tabular-nums mt-0.5 block">
            {latestSync
              ? `+${latestSync.playersAdded} / -${latestSync.playersWaived}`
              : 'Baseline'}
          </span>
          <span className="text-[11px] font-sans text-neutral-500 mt-1 block">
            {latestSync
              ? `${latestSync.playersTraded} traded · ${latestSync.contractsUpdated} salaries updated`
              : 'Run bun run db:sync to update'}
          </span>
        </div>

        <div className="bg-[#161B22] border border-neutral-800 rounded-lg p-3.5">
          <span className="text-[11px] font-sans text-neutral-400 block">Payroll Shifts ({currentSeason})</span>
          <span className="text-xl font-bold text-white tabular-nums mt-0.5 block">
            {changedDeltas.length}
          </span>
          <span className="text-[11px] font-sans text-neutral-500 mt-1 block">
            Franchises moved since prior snapshot
          </span>
        </div>
      </div>

      {/* Team Payroll Deltas Table (when snapshots exist with movement) */}
      {changedDeltas.length > 0 && (
        <section className="bg-[#161B22] border border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-[#0E121A] border-b border-neutral-800 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              Franchise Financial Shifts Since Prior Sync ({currentSeason})
            </h2>
            <span className="text-[11px] text-neutral-400 font-mono tabular-nums">
              {changedDeltas.length} teams updated
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-[#0E121A]/60 text-neutral-400 border-b border-neutral-800">
                <tr>
                  <th className="py-2.5 px-4 font-normal font-sans">Franchise</th>
                  <th className="py-2.5 px-3 font-normal text-center">Roster Δ</th>
                  <th className="py-2.5 px-3 font-normal text-right">Payroll Δ</th>
                  <th className="py-2.5 px-3 font-normal text-right">Tax Bill Δ</th>
                  <th className="py-2.5 px-4 font-normal font-sans">Apron Status Transition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/70">
                {changedDeltas.slice(0, 12).map((d) => {
                  const team = teamNameById.get(d.teamId);
                  const crossed = d.previousApronStatus && d.previousApronStatus !== d.latestApronStatus;
                  return (
                    <tr
                      key={`${d.season}-${d.teamId}`}
                      onClick={() => {
                        onSelectTeam(d.teamId);
                        onNavigateToRoster();
                      }}
                      className="hover:bg-neutral-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-sans text-white font-medium">
                        {team ? `${team.city} ${team.name}` : d.teamId.toUpperCase()}{' '}
                        <span className="font-mono text-[11px] text-neutral-500">
                          ({team?.abbreviation ?? d.teamId.toUpperCase()})
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums text-neutral-300">
                        {d.rosterCountDelta > 0 ? `+${d.rosterCountDelta}` : d.rosterCountDelta}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                        <span className={d.payrollDelta > 0 ? 'text-amber-400' : d.payrollDelta < 0 ? 'text-emerald-400' : 'text-neutral-400'}>
                          {formatDeltaCurrency(d.payrollDelta)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        <span className={d.taxBillDelta > 0 ? 'text-rose-400' : d.taxBillDelta < 0 ? 'text-emerald-400' : 'text-neutral-400'}>
                          {d.taxBillDelta === 0 ? '—' : formatDeltaCurrency(d.taxBillDelta)}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-sans text-neutral-300">
                        {crossed ? (
                          <span className="inline-flex items-center gap-1.5 text-orange-300">
                            <span>{d.previousApronStatus}</span>
                            <ArrowRight className="w-3 h-3" />
                            <span className="font-semibold">{d.latestApronStatus}</span>
                          </span>
                        ) : (
                          <span>{d.latestApronStatus}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#161B22] p-3 rounded-lg border border-neutral-800">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search player, team abbreviation, or transaction note..."
            className="w-full bg-[#0E121A] border border-neutral-700 rounded-md pl-9 pr-3 py-1.5 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-orange-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1 bg-[#0E121A] border border-neutral-700 p-0.5 rounded-md text-xs">
            {(['all', 'trade', 'signing', 'waiver', 'contract_update'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-2.5 py-1 rounded text-xs whitespace-nowrap shrink-0 transition-colors ${
                  typeFilter === t
                    ? 'bg-orange-500 text-white font-semibold'
                    : 'text-neutral-400 hover:text-white'
                }`}
              >
                {TX_TYPE_LABELS[t]}
              </button>
            ))}
          </div>

          <select
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value)}
            aria-label="Filter transactions by team"
            className="bg-[#0E121A] border border-neutral-700 text-white text-xs rounded-md px-2.5 py-1.5 focus:outline-none focus:border-orange-500 cursor-pointer"
          >
            <option value="all">All 30 Teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.city} {t.name} ({t.abbreviation})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Transactions Ledger */}
      <div className="bg-[#161B22] border border-neutral-800 rounded-lg overflow-hidden">
        {filteredTransactions.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-white">
              {transactions.length === 0
                ? 'No live transactions synced yet'
                : 'No transactions match your active filters'}
            </p>
            <p className="text-xs text-neutral-400 max-w-md mx-auto leading-relaxed">
              {transactions.length === 0
                ? 'Run the daily GitHub Actions sync workflow or execute the local Bun sync command to populate live ESPN rosters, trades, signings, and waivers.'
                : 'Adjust the move type, team filter, or search query to view additional league transactions.'}
            </p>
            {transactions.length === 0 ? (
              <p className="inline-block text-xs font-mono text-neutral-300 bg-[#0E121A] border border-neutral-800 rounded-md px-3 py-1.5">
                bun run db:sync
              </p>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('all');
                  setTeamFilter('all');
                  setSearchQuery('');
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded-md transition-colors"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0E121A] text-neutral-400 border-b border-neutral-800 font-mono">
                <tr>
                  <th className="py-3 px-4 font-normal">Date</th>
                  <th className="py-3 px-3 font-normal font-sans">Type</th>
                  <th className="py-3 px-3 font-normal font-sans">Player / Move</th>
                  <th className="py-3 px-3 font-normal font-sans">Teams</th>
                  <th className="py-3 px-3 font-normal text-right">Salary Impact</th>
                  <th className="py-3 px-4 font-normal font-sans">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/70">
                {filteredTransactions.map((tx) => {
                  const targetTeamId = tx.toTeamId ?? tx.fromTeamId;
                  return (
                    <tr key={tx.id} className="hover:bg-neutral-800/40 transition-colors">
                      <td className="py-3 px-4 font-mono text-[11px] text-neutral-400 whitespace-nowrap tabular-nums">
                        {formatShortDate(tx.occurredAt)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`font-medium capitalize ${txTypeClass(tx.type)}`}>
                          {tx.type === 'contract_update' ? 'Contract' : tx.type}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-medium text-white whitespace-nowrap">
                        {tx.playerName}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] whitespace-nowrap">
                        {tx.fromTeamAbbreviation && tx.toTeamAbbreviation ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (tx.toTeamId) {
                                onSelectTeam(tx.toTeamId);
                                onNavigateToRoster();
                              }
                            }}
                            className="text-neutral-300 hover:text-orange-400 transition-colors"
                          >
                            {tx.fromTeamAbbreviation} → {tx.toTeamAbbreviation}
                          </button>
                        ) : targetTeamId ? (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectTeam(targetTeamId);
                              onNavigateToRoster();
                            }}
                            className="text-neutral-300 hover:text-orange-400 transition-colors"
                          >
                            {tx.toTeamAbbreviation ?? tx.fromTeamAbbreviation}
                          </button>
                        ) : (
                          <span className="text-neutral-500">League</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {tx.salaryImpact === 0 ? (
                          <span className="text-neutral-500">—</span>
                        ) : (
                          <span className={tx.salaryImpact > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                            {formatDeltaCurrency(tx.salaryImpact)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-neutral-300 min-w-[260px]">
                        <span className="block">{tx.summary}</span>
                        <span className="text-[10px] text-neutral-500 font-mono">
                          Source: {sourceLabel(tx.source)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Sync Run Audit Log */}
      {syncRuns.length > 0 && (
        <section className="bg-[#161B22] border border-neutral-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-[#0E121A] border-b border-neutral-800">
            <h2 className="text-sm font-semibold text-white">Recent Sync Runs</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-[#0E121A]/60 text-neutral-400 border-b border-neutral-800">
                <tr>
                  <th className="py-2.5 px-4 font-normal">Timestamp</th>
                  <th className="py-2.5 px-3 font-normal font-sans">Mode</th>
                  <th className="py-2.5 px-3 font-normal text-center">Teams</th>
                  <th className="py-2.5 px-3 font-normal text-center">Added</th>
                  <th className="py-2.5 px-3 font-normal text-center">Traded</th>
                  <th className="py-2.5 px-3 font-normal text-center">Removed</th>
                  <th className="py-2.5 px-3 font-normal text-center">Contracts</th>
                  <th className="py-2.5 px-4 font-normal font-sans">Sources</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/70">
                {syncRuns.map((run) => (
                  <tr key={run.id} className="hover:bg-neutral-800/30">
                    <td className="py-2.5 px-4 text-neutral-300 tabular-nums whitespace-nowrap">
                      {formatDateTime(run.syncedAt)}
                    </td>
                    <td className="py-2.5 px-3 font-sans text-neutral-200 whitespace-nowrap">
                      {run.mode === 'rosters_and_contracts' ? 'Rosters + Contracts' : 'Rosters Only'}
                    </td>
                    <td className="py-2.5 px-3 text-center text-neutral-300 tabular-nums">
                      {run.teamsUpdated}/30
                    </td>
                    <td className="py-2.5 px-3 text-center text-emerald-400 tabular-nums">
                      +{run.playersAdded}
                    </td>
                    <td className="py-2.5 px-3 text-center text-sky-400 tabular-nums">
                      {run.playersTraded}
                    </td>
                    <td className="py-2.5 px-3 text-center text-rose-400 tabular-nums">
                      -{run.playersWaived}
                    </td>
                    <td className="py-2.5 px-3 text-center text-amber-400 tabular-nums">
                      {run.contractsUpdated}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-neutral-400 min-w-[220px]">
                      <span>{run.rosterSource} · {run.contractSource}</span>
                      {run.warnings && (
                        <span className="block text-[10px] text-amber-400 mt-0.5 truncate max-w-md" title={run.warnings}>
                          Note: {run.warnings}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
