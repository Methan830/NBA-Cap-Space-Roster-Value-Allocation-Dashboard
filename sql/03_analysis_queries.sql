-- =============================================================================
-- NBA Cap Space & Roster Value Allocation — SQL Analysis Queries
-- Executed directly by scripts/build-data.ts using Bun's built-in bun:sqlite.
-- Each query block starts with "-- @query: <name>" and ends with a semicolon.
-- =============================================================================

-- @query: cba_seasons
-- Returns CBA salary cap, luxury tax, apron thresholds, and exceptions per season.
SELECT
  season,
  salary_cap AS salaryCap,
  minimum_floor AS minimumFloor,
  luxury_tax AS luxuryTax,
  first_apron AS firstApron,
  second_apron AS secondApron,
  non_taxpayer_mle AS nonTaxpayerMle,
  taxpayer_mle AS taxpayerMle,
  bi_annual_exception AS biAnnualException,
  minimum_salary AS minimumSalary,
  notes
FROM cba_seasons
ORDER BY season ASC;

-- @query: tax_brackets
-- Returns progressive luxury tax bracket multipliers (standard vs. repeater).
SELECT
  min_excess AS min,
  max_excess AS max,
  standard_rate AS standardRate,
  repeater_rate AS repeaterRate
FROM tax_brackets
ORDER BY bracket_order ASC;

-- @query: apron_restrictions
-- Returns ordered first-apron and second-apron CBA operating restrictions.
SELECT
  apron_level AS apronLevel,
  sort_order AS sortOrder,
  rule_text AS ruleText
FROM apron_restrictions
ORDER BY apron_level ASC, sort_order ASC;

-- @query: teams
-- Returns all 30 NBA franchises.
SELECT
  id,
  name,
  city,
  abbreviation,
  conference,
  division,
  primary_color AS primaryColor,
  secondary_color AS secondaryColor,
  is_repeater_taxpayer AS isRepeaterTaxpayer
FROM teams
ORDER BY conference ASC, division ASC, city ASC, name ASC;

-- @query: roster_contracts
-- Returns full player + contract ledger joined with team payroll share and surplus value.
SELECT
  vpc.player_id AS id,
  vpc.team_id AS teamId,
  vpc.team_abbreviation AS teamAbbreviation,
  vpc.team_name AS teamName,
  vpc.player_name AS name,
  vpc.jersey_number AS jerseyNumber,
  vpc.position,
  vpc.age,
  vpc.experience_years AS experienceYears,
  vpc.tier,
  vpc.estimated_market_value AS estimatedMarketValue,
  vpc.player_notes AS notes,
  vpc.current_salary AS currentSalary,
  vpc.next_salary AS nextSalary,
  vpc.years_remaining AS yearsRemaining,
  vpc.guaranteed_amount AS guaranteedAmount,
  vpc.contract_type AS contractType,
  vpc.option_type AS optionType,
  vpc.is_expiring AS isExpiring,
  vpc.contract_notes AS contractNotes,
  vpc.external_id AS externalId,
  vpc.last_synced_at AS lastSyncedAt,
  vpc.data_source AS dataSource,
  vpc.last_updated_at AS lastUpdatedAt,
  vpc.surplus_value AS surplusValue,
  ROUND(
    CASE
      WHEN tpt.active_payroll > 0
      THEN CAST(vpc.current_salary AS REAL) / tpt.active_payroll
      ELSE 0
    END,
    4
  ) AS pctOfPayroll
FROM v_player_contracts vpc
JOIN v_team_payroll_totals tpt ON tpt.team_id = vpc.team_id
ORDER BY vpc.team_id ASC, vpc.current_salary DESC, vpc.player_name ASC;

-- @query: free_agents
-- Returns free agent candidate pool ordered by projected annual salary.
SELECT
  id,
  name,
  position,
  age,
  previous_team AS previousTeam,
  projected_annual_salary AS projectedAnnualSalary,
  projected_years AS projectedYears,
  tier,
  estimated_market_value AS estimatedMarketValue,
  contract_type AS contractType,
  option_type AS optionType
FROM free_agents
ORDER BY projected_annual_salary DESC, sort_order ASC;

-- @query: team_financial_summaries
-- Computes team cap space, tax room, apron margins, tier spending, and surplus ROI per season.
SELECT
  s.season,
  t.team_id AS teamId,
  t.abbreviation,
  t.team_name AS teamName,
  t.conference,
  t.division,
  t.is_repeater_taxpayer AS isRepeaterTaxpayer,
  t.roster_count AS rosterCount,
  t.active_payroll AS activePayroll,
  0 AS deadCap,
  t.active_payroll AS totalCapAllocations,
  (s.salary_cap - t.active_payroll) AS capSpace,
  (s.luxury_tax - t.active_payroll) AS taxRoom,
  (s.first_apron - t.active_payroll) AS firstApronRoom,
  (s.second_apron - t.active_payroll) AS secondApronRoom,
  CASE
    WHEN t.active_payroll <= s.salary_cap THEN 'Under Cap'
    WHEN t.active_payroll <= s.luxury_tax THEN 'Over Cap / Below Tax'
    WHEN t.active_payroll <= s.first_apron THEN 'In Luxury Tax'
    WHEN t.active_payroll <= s.second_apron THEN 'First Apron'
    ELSE 'Second Apron'
  END AS financialStatus,
  t.star_spend AS starSpend,
  t.starter_spend AS starterSpend,
  t.rotation_spend AS rotationSpend,
  t.developmental_spend AS developmentalSpend,
  t.total_market_value AS totalMarketValue,
  t.net_surplus_value AS netSurplusValue,
  ROUND(
    CASE
      WHEN t.active_payroll > 0
      THEN CAST(t.total_market_value AS REAL) / t.active_payroll
      ELSE 1.0
    END,
    4
  ) AS surplusRatio,
  t.total_guaranteed AS totalGuaranteed,
  t.expiring_count AS expiringCount,
  t.expiring_salary AS expiringSalary,
  t.avg_age AS avgAge
FROM v_team_payroll_totals t
CROSS JOIN cba_seasons s
ORDER BY s.season ASC, t.active_payroll DESC;

-- @query: league_tier_averages
-- Returns league-wide spending allocation share by roster tier.
SELECT
  p.tier,
  COUNT(p.id) AS playerCount,
  SUM(c.current_salary) AS totalSpend,
  ROUND(AVG(c.current_salary), 0) AS avgSalary,
  SUM(p.estimated_market_value) AS totalMarketValue,
  SUM(p.estimated_market_value - c.current_salary) AS totalSurplus,
  ROUND(
    CAST(SUM(c.current_salary) AS REAL) /
      NULLIF((SELECT SUM(current_salary) FROM contracts), 0),
    4
  ) AS pctOfLeaguePayroll
FROM players p
JOIN contracts c ON c.player_id = p.id
GROUP BY p.tier
ORDER BY totalSpend DESC;

-- =============================================================================
-- Extra Front-Office Cap Analysis Queries
-- =============================================================================

-- @query: expiring_contract_cohorts
-- Ranks franchises by expiring contract dollars (upcoming cap relief flexibility).
SELECT
  t.team_id AS teamId,
  t.abbreviation,
  t.team_name AS teamName,
  t.conference,
  t.roster_count AS rosterCount,
  t.expiring_count AS expiringCount,
  t.expiring_salary AS expiringSalary,
  t.active_payroll AS activePayroll,
  ROUND(
    CASE
      WHEN t.active_payroll > 0
      THEN CAST(t.expiring_salary AS REAL) / t.active_payroll
      ELSE 0
    END,
    4
  ) AS expiringPctOfPayroll
FROM v_team_payroll_totals t
WHERE t.expiring_count > 0
ORDER BY t.expiring_salary DESC, t.expiring_count DESC;

-- @query: positional_spend_distribution
-- Breaks down league-wide spending, player count, average salary, age, and surplus by position.
SELECT
  p.position,
  COUNT(p.id) AS playerCount,
  SUM(c.current_salary) AS totalSpend,
  ROUND(AVG(c.current_salary), 0) AS avgSalary,
  ROUND(AVG(p.age), 1) AS avgAge,
  SUM(p.estimated_market_value) AS totalMarketValue,
  SUM(p.estimated_market_value - c.current_salary) AS netSurplus,
  ROUND(
    CAST(SUM(c.current_salary) AS REAL) /
      NULLIF((SELECT SUM(current_salary) FROM contracts), 0),
    4
  ) AS pctOfLeaguePayroll
FROM players p
JOIN contracts c ON c.player_id = p.id
GROUP BY p.position
ORDER BY totalSpend DESC;

-- @query: repeater_tax_exposure
-- Identifies repeater-tax and over-tax franchises for the 2026-27 focus season, ranked by overage.
SELECT
  t.team_id AS teamId,
  t.abbreviation,
  t.team_name AS teamName,
  t.conference,
  t.active_payroll AS activePayroll,
  s.luxury_tax AS luxuryTaxLine,
  (t.active_payroll - s.luxury_tax) AS taxOverage,
  t.is_repeater_taxpayer AS isRepeaterTaxpayer,
  CASE
    WHEN t.active_payroll > s.second_apron THEN 'Second Apron'
    WHEN t.active_payroll > s.first_apron THEN 'First Apron'
    WHEN t.active_payroll > s.luxury_tax THEN 'In Luxury Tax'
    ELSE 'Below Tax'
  END AS taxTier
FROM v_team_payroll_totals t
JOIN cba_seasons s ON s.season = '2026-27'
WHERE t.is_repeater_taxpayer = 1 OR t.active_payroll > s.luxury_tax
ORDER BY taxOverage DESC, t.active_payroll DESC;

-- @query: top_value_steals
-- Top 10 league-wide contracts ranked by positive market-value surplus.
SELECT
  player_id AS playerId,
  player_name AS playerName,
  team_id AS teamId,
  team_abbreviation AS teamAbbreviation,
  team_name AS teamName,
  position,
  age,
  tier,
  contract_type AS contractType,
  current_salary AS currentSalary,
  estimated_market_value AS estimatedMarketValue,
  surplus_value AS surplusValue
FROM v_player_contracts
ORDER BY surplus_value DESC, current_salary ASC
LIMIT 10;

-- @query: top_cap_anchors
-- Top 10 league-wide contracts ranked by negative surplus (highest salary vs. estimated value deficit).
SELECT
  player_id AS playerId,
  player_name AS playerName,
  team_id AS teamId,
  team_abbreviation AS teamAbbreviation,
  team_name AS teamName,
  position,
  age,
  tier,
  contract_type AS contractType,
  current_salary AS currentSalary,
  estimated_market_value AS estimatedMarketValue,
  surplus_value AS surplusValue
FROM v_player_contracts
ORDER BY surplus_value ASC, current_salary DESC
LIMIT 10;

-- =============================================================================
-- Live Sync Audit, Transactions & Financial Delta Queries
-- =============================================================================

-- @query: sync_runs
-- Returns recent sync runs ordered newest first for provenance tracking.
SELECT
  id,
  synced_at AS syncedAt,
  mode,
  roster_source AS rosterSource,
  contract_source AS contractSource,
  season,
  teams_updated AS teamsUpdated,
  players_added AS playersAdded,
  players_waived AS playersWaived,
  players_traded AS playersTraded,
  contracts_updated AS contractsUpdated,
  transactions_seen AS transactionsSeen,
  warnings
FROM sync_runs
ORDER BY synced_at DESC
LIMIT 15;

-- @query: transactions
-- Returns recent league transactions (trades, signings, waivers, contract updates) joined with team info.
SELECT
  tr.id,
  tr.occurred_at AS occurredAt,
  tr.type,
  tr.player_name AS playerName,
  tr.from_team_id AS fromTeamId,
  ft.abbreviation AS fromTeamAbbreviation,
  ft.city || ' ' || ft.name AS fromTeamName,
  tr.to_team_id AS toTeamId,
  tt.abbreviation AS toTeamAbbreviation,
  tt.city || ' ' || tt.name AS toTeamName,
  tr.salary_impact AS salaryImpact,
  tr.summary,
  tr.source
FROM transactions tr
LEFT JOIN teams ft ON ft.id = tr.from_team_id
LEFT JOIN teams tt ON tt.id = tr.to_team_id
ORDER BY tr.occurred_at DESC, tr.id ASC
LIMIT 150;

-- @query: team_financial_deltas
-- Compares each franchise's latest synced snapshot against its previous snapshot to surface payroll & tax deltas.
WITH ranked_snapshots AS (
  SELECT
    season,
    team_id,
    snapshot_date,
    roster_count,
    active_payroll,
    cap_space,
    luxury_tax_bill,
    apron_status,
    ROW_NUMBER() OVER (PARTITION BY season, team_id ORDER BY snapshot_date DESC, sync_id DESC) AS rn
  FROM team_financial_snapshots
)
SELECT
  curr.season,
  curr.team_id AS teamId,
  curr.snapshot_date AS latestSnapshotDate,
  prev.snapshot_date AS previousSnapshotDate,
  curr.active_payroll AS latestPayroll,
  COALESCE(prev.active_payroll, curr.active_payroll) AS previousPayroll,
  (curr.active_payroll - COALESCE(prev.active_payroll, curr.active_payroll)) AS payrollDelta,
  (curr.cap_space - COALESCE(prev.cap_space, curr.cap_space)) AS capSpaceDelta,
  (curr.luxury_tax_bill - COALESCE(prev.luxury_tax_bill, curr.luxury_tax_bill)) AS taxBillDelta,
  (curr.roster_count - COALESCE(prev.roster_count, curr.roster_count)) AS rosterCountDelta,
  prev.apron_status AS previousApronStatus,
  curr.apron_status AS latestApronStatus
FROM ranked_snapshots curr
LEFT JOIN ranked_snapshots prev
  ON prev.season = curr.season
  AND prev.team_id = curr.team_id
  AND prev.rn = 2
WHERE curr.rn = 1
ORDER BY curr.season ASC, ABS(curr.active_payroll - COALESCE(prev.active_payroll, curr.active_payroll)) DESC;
