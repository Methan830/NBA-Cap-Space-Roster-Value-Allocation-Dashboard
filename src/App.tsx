/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Header, NavPage } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { LeagueOverviewPage } from './components/pages/LeagueOverviewPage';
import { TeamRosterPage } from './components/pages/TeamRosterPage';
import { RosterValueAllocationPage } from './components/pages/RosterValueAllocationPage';
import { SalaryCapSimulatorPage } from './components/pages/SalaryCapSimulatorPage';
import { TeamComparisonPage } from './components/pages/TeamComparisonPage';
import { TransactionsPage } from './components/pages/TransactionsPage';
import { CbaRulesModal } from './components/common/CbaRulesModal';
import { useDashboardData } from './hooks/useDashboardData';
import { SeasonYear } from './types/nba';
import { Database, ShieldCheck, AlertCircle, RotateCcw } from 'lucide-react';

function getGithubActionsWorkflowUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname;
  if (!host.endsWith('.github.io')) return null;
  const owner = host.replace(/\.github\.io$/, '');
  const repoSegment = window.location.pathname.split('/').filter(Boolean)[0];
  if (!owner || !repoSegment) return null;
  return `https://github.com/${owner}/${repoSegment}/actions/workflows/sync-nba-data.yml`;
}

export default function App() {
  const [activePage, setActivePage] = useState<NavPage>('league');
  const [currentSeason, setCurrentSeason] = useState<SeasonYear>('2026-27');
  const [selectedTeamId, setSelectedTeamId] = useState<string>('bos');
  const [cbaModalOpen, setCbaModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const { data, isLoading, isRefreshing, error, refreshFeedback, retry, refresh } = useDashboardData();
  const githubWorkflowUrl = getGithubActionsWorkflowUrl();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0B0E14] text-neutral-100 flex flex-col font-sans">
        <Header
          activePage={activePage}
          onSelectPage={setActivePage}
          onOpenCbaRules={() => {}}
          currentSeason={currentSeason}
          onSeasonChange={setCurrentSeason}
          mobileMenuOpen={mobileMenuOpen}
          onToggleMobileMenu={() => setMobileMenuOpen(!mobileMenuOpen)}
        />
        <div className="flex-1 flex w-full max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">
          <div className="w-full space-y-6 animate-pulse">
            <div className="h-10 w-80 bg-neutral-800/70 rounded-lg" />
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-24 bg-[#161B22] border border-neutral-800 rounded-lg" />
              ))}
            </div>
            <div className="h-16 bg-[#161B22] border border-neutral-800 rounded-lg" />
            <div className="h-96 bg-[#161B22] border border-neutral-800 rounded-lg" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#0B0E14] text-neutral-100 flex items-center justify-center p-6 font-sans">
        <div className="max-w-md w-full bg-[#161B22] border border-neutral-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-rose-400">
            <AlertCircle className="w-5 h-5 shrink-0" />
            <h1 className="text-base font-semibold text-white">Unable to Load SQLite Dataset</h1>
          </div>
          <p className="text-xs text-neutral-400 leading-relaxed">
            {error ?? 'Exported JSON files were not found at ./data/dashboard.json.'}
          </p>
          <p className="text-xs text-neutral-400 bg-[#0E121A] border border-neutral-800 rounded-md px-3 py-2 font-mono">
            Run: bun run db:export
          </p>
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-500 rounded-lg transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retry Loading
          </button>
        </div>
      </div>
    );
  }

  const { teams, cbaRulesBySeason, taxBrackets, apronRestrictions, freeAgents, insights, meta } = data;
  const syncRuns = data.syncRuns ?? [];
  const transactions = data.transactions ?? [];
  const seasonFinancialDeltas = insights.financialDeltasBySeason?.[currentSeason] ?? [];
  const selectedTeamDelta = seasonFinancialDeltas.find((d) => d.teamId === selectedTeamId) ?? null;
  const currentRules = cbaRulesBySeason[currentSeason];
  const updatedLabel = new Date(meta.latestSync?.syncedAt ?? meta.generatedAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

  return (
    <div className="min-h-screen bg-[#0B0E14] text-neutral-100 flex flex-col font-sans selection:bg-orange-500/30 selection:text-orange-200">
      {/* Executive Top Navigation adhering to Top Bar Contract */}
      <Header
        activePage={activePage}
        onSelectPage={setActivePage}
        onOpenCbaRules={() => setCbaModalOpen(true)}
        currentSeason={currentSeason}
        onSeasonChange={setCurrentSeason}
        mobileMenuOpen={mobileMenuOpen}
        onToggleMobileMenu={() => setMobileMenuOpen(!mobileMenuOpen)}
      />

      {/* Main Layout Body */}
      <div className="flex-1 flex w-full max-w-7xl mx-auto">
        {/* Left-Hand Navigation Sidebar */}
        <Sidebar
          activePage={activePage}
          onSelectPage={setActivePage}
          currentSeason={currentSeason}
          onSeasonChange={setCurrentSeason}
          selectedTeamId={selectedTeamId}
          onSelectTeam={setSelectedTeamId}
          teams={teams}
          cbaRulesBySeason={cbaRulesBySeason}
        />

        {/* Dynamic Main Content Viewport */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">
          {activePage === 'league' && (
            <LeagueOverviewPage
              teams={teams}
              rules={currentRules}
              taxBrackets={taxBrackets}
              insights={insights}
              meta={meta}
              financialDeltas={seasonFinancialDeltas}
              transactionCount={transactions.length}
              currentSeason={currentSeason}
              onSeasonChange={setCurrentSeason}
              onSelectTeam={setSelectedTeamId}
              onNavigateToRoster={() => setActivePage('roster')}
              onNavigateToTransactions={() => setActivePage('transactions')}
              isRefreshing={isRefreshing}
              refreshFeedback={refreshFeedback}
              onRefresh={refresh}
              githubWorkflowUrl={githubWorkflowUrl}
            />
          )}

          {activePage === 'roster' && (
            <TeamRosterPage
              teams={teams}
              selectedTeamId={selectedTeamId}
              onSelectTeam={setSelectedTeamId}
              rules={currentRules}
              taxBrackets={taxBrackets}
              financialDelta={selectedTeamDelta}
            />
          )}

          {activePage === 'allocation' && (
            <RosterValueAllocationPage
              teams={teams}
              selectedTeamId={selectedTeamId}
              onSelectTeam={setSelectedTeamId}
              rules={currentRules}
              taxBrackets={taxBrackets}
            />
          )}

          {activePage === 'simulator' && (
            <SalaryCapSimulatorPage
              teams={teams}
              selectedTeamId={selectedTeamId}
              onSelectTeam={setSelectedTeamId}
              rules={currentRules}
              currentSeason={currentSeason}
              taxBrackets={taxBrackets}
              freeAgents={freeAgents}
              apronRestrictions={apronRestrictions}
            />
          )}

          {activePage === 'comparison' && (
            <TeamComparisonPage
              teams={teams}
              rules={currentRules}
              taxBrackets={taxBrackets}
            />
          )}

          {activePage === 'transactions' && (
            <TransactionsPage
              teams={teams}
              transactions={transactions}
              syncRuns={syncRuns}
              financialDeltas={seasonFinancialDeltas}
              meta={meta}
              currentSeason={currentSeason}
              isRefreshing={isRefreshing}
              refreshFeedback={refreshFeedback}
              onRefresh={refresh}
              onSelectTeam={setSelectedTeamId}
              onNavigateToRoster={() => setActivePage('roster')}
              githubWorkflowUrl={githubWorkflowUrl}
            />
          )}
        </main>
      </div>

      {/* CBA Rules & Aprons Reference Modal */}
      <CbaRulesModal
        isOpen={cbaModalOpen}
        onClose={() => setCbaModalOpen(false)}
        currentSeason={currentSeason}
        cbaRulesBySeason={cbaRulesBySeason}
        taxBrackets={taxBrackets}
        apronRestrictions={apronRestrictions}
      />

      {/* Domain-Compliant Data Integrity Footer */}
      <footer className="border-t border-neutral-800/80 bg-[#0E121A] py-6 px-4 sm:px-6 lg:px-8 mt-auto text-xs text-neutral-400">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row items-center gap-2 text-center sm:text-left">
            <span className="font-semibold text-neutral-300">
              NBA Cap Space & Roster Value Allocation Dashboard
            </span>
            <span className="hidden sm:inline text-neutral-600">·</span>
            <span>Season: {currentSeason} Projections</span>
            <span className="hidden sm:inline text-neutral-600">·</span>
            <span>Exported: {updatedLabel}</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] text-neutral-400">
            <span className="flex items-center gap-1">
              <Database className="w-3.5 h-3.5 text-orange-400" />
              SQLite (bun:sqlite) · {meta.counts.teams} Teams · {meta.counts.playersAndContracts} Contracts · {meta.queryCount} Queries
            </span>
            <span className="text-neutral-600">·</span>
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
              2023 NBA CBA Rules
            </span>
          </div>
        </div>
        <div className="max-w-7xl mx-auto mt-2 text-center sm:text-left text-[10px] text-neutral-400">
          Disclaimer: Active rosters & transactions refresh automatically via ESPN public API when synced. Contract figures combine verified API data (when BALLDONTLIE_API_KEY is configured), seeded baseline contracts in /sql/02_seed.sql, and CBA-derived estimates for newly added players.
        </div>
      </footer>
    </div>
  );
}
