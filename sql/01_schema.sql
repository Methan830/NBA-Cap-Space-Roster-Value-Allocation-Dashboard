-- =============================================================================
-- NBA Cap Space & Roster Value Allocation Database Schema (SQLite)
-- Rebuilt automatically from /sql/01_schema.sql + /sql/02_seed.sql via Bun
-- =============================================================================

PRAGMA foreign_keys = ON;

-- -----------------------------------------------------------------------------
-- 1. CBA Season Thresholds & Exceptions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cba_seasons (
  season                TEXT PRIMARY KEY,
  salary_cap            INTEGER NOT NULL CHECK (salary_cap > 0),
  minimum_floor         INTEGER NOT NULL CHECK (minimum_floor > 0),
  luxury_tax            INTEGER NOT NULL CHECK (luxury_tax >= salary_cap),
  first_apron           INTEGER NOT NULL CHECK (first_apron >= luxury_tax),
  second_apron          INTEGER NOT NULL CHECK (second_apron >= first_apron),
  non_taxpayer_mle      INTEGER NOT NULL CHECK (non_taxpayer_mle >= 0),
  taxpayer_mle          INTEGER NOT NULL CHECK (taxpayer_mle >= 0),
  bi_annual_exception   INTEGER NOT NULL CHECK (bi_annual_exception >= 0),
  minimum_salary        INTEGER NOT NULL CHECK (minimum_salary >= 0),
  notes                 TEXT NOT NULL DEFAULT ''
);

-- -----------------------------------------------------------------------------
-- 2. Progressive Luxury Tax Brackets
--    max_excess IS NULL represents the unbounded top bracket.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tax_brackets (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  bracket_order   INTEGER NOT NULL UNIQUE,
  min_excess      INTEGER NOT NULL CHECK (min_excess >= 0),
  max_excess      INTEGER,
  standard_rate   REAL NOT NULL CHECK (standard_rate >= 0),
  repeater_rate   REAL NOT NULL CHECK (repeater_rate >= standard_rate)
);

-- -----------------------------------------------------------------------------
-- 3. Apron Operating Restrictions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS apron_restrictions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  apron_level   TEXT NOT NULL CHECK (apron_level IN ('firstApron', 'secondApron')),
  sort_order    INTEGER NOT NULL,
  rule_text     TEXT NOT NULL,
  UNIQUE (apron_level, sort_order)
);

-- -----------------------------------------------------------------------------
-- 4. NBA Franchises (All 30 Teams)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS teams (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  city                  TEXT NOT NULL,
  abbreviation          TEXT NOT NULL UNIQUE,
  conference            TEXT NOT NULL CHECK (conference IN ('Eastern', 'Western')),
  division              TEXT NOT NULL CHECK (
    division IN ('Atlantic', 'Central', 'Southeast', 'Northwest', 'Pacific', 'Southwest')
  ),
  primary_color         TEXT NOT NULL,
  secondary_color       TEXT NOT NULL,
  is_repeater_taxpayer  INTEGER NOT NULL DEFAULT 0 CHECK (is_repeater_taxpayer IN (0, 1))
);

-- -----------------------------------------------------------------------------
-- 5. Active Roster Players
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS players (
  id                      TEXT PRIMARY KEY,
  team_id                 TEXT NOT NULL,
  name                    TEXT NOT NULL,
  jersey_number           TEXT NOT NULL,
  position                TEXT NOT NULL CHECK (position IN ('PG', 'SG', 'SF', 'PF', 'C', 'G', 'F')),
  age                     INTEGER NOT NULL CHECK (age >= 18 AND age <= 50),
  experience_years        INTEGER NOT NULL CHECK (experience_years >= 0),
  tier                    TEXT NOT NULL CHECK (tier IN ('Star', 'Starter', 'Rotation', 'Developmental')),
  estimated_market_value  INTEGER NOT NULL CHECK (estimated_market_value >= 0),
  notes                   TEXT,
  sort_order              INTEGER NOT NULL DEFAULT 0,
  external_id             TEXT,
  last_synced_at          TEXT,
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- 6. Player Contracts & Salaries (1-to-1 with players)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contracts (
  player_id           TEXT PRIMARY KEY,
  current_salary      INTEGER NOT NULL CHECK (current_salary >= 0),
  next_salary         INTEGER CHECK (next_salary IS NULL OR next_salary >= 0),
  years_remaining     INTEGER NOT NULL CHECK (years_remaining >= 0),
  guaranteed_amount   INTEGER NOT NULL CHECK (guaranteed_amount >= 0),
  contract_type       TEXT NOT NULL CHECK (
    contract_type IN (
      'Supermax', 'Max', 'Bird Exception', 'Mid-Level', 'Bi-Annual',
      'Rookie Scale', 'Veteran Minimum', 'Two-Way', 'Dead Money', 'Cap Space'
    )
  ),
  option_type         TEXT NOT NULL CHECK (
    option_type IN (
      'None', 'Player Option', 'Team Option', 'Early Termination',
      'Non-Guaranteed', 'Partially Guaranteed', 'Two-Way', 'Dead Money'
    )
  ),
  is_expiring         INTEGER NOT NULL DEFAULT 0 CHECK (is_expiring IN (0, 1)),
  notes               TEXT,
  data_source         TEXT NOT NULL DEFAULT 'seeded_baseline' CHECK (
    data_source IN ('verified_api', 'seeded_baseline', 'estimated_cba')
  ),
  last_updated_at     TEXT,
  FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- 7. Free Agent Candidate Pool (for Cap Simulator)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS free_agents (
  id                       TEXT PRIMARY KEY,
  name                     TEXT NOT NULL,
  position                 TEXT NOT NULL CHECK (position IN ('PG', 'SG', 'SF', 'PF', 'C', 'G', 'F')),
  age                      INTEGER NOT NULL CHECK (age >= 18 AND age <= 50),
  previous_team            TEXT NOT NULL,
  projected_annual_salary  INTEGER NOT NULL CHECK (projected_annual_salary >= 0),
  projected_years          INTEGER NOT NULL CHECK (projected_years >= 1),
  tier                     TEXT NOT NULL CHECK (tier IN ('Star', 'Starter', 'Rotation', 'Developmental')),
  estimated_market_value   INTEGER NOT NULL CHECK (estimated_market_value >= 0),
  contract_type            TEXT NOT NULL,
  option_type              TEXT NOT NULL,
  sort_order               INTEGER NOT NULL DEFAULT 0
);

-- -----------------------------------------------------------------------------
-- 8. Sync Run Audit History
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_runs (
  id                TEXT PRIMARY KEY,
  synced_at         TEXT NOT NULL,
  mode              TEXT NOT NULL CHECK (mode IN ('rosters_and_contracts', 'rosters_only', 'baseline_only')),
  roster_source     TEXT NOT NULL,
  contract_source   TEXT NOT NULL,
  season            TEXT NOT NULL,
  teams_updated     INTEGER NOT NULL DEFAULT 0,
  players_added     INTEGER NOT NULL DEFAULT 0,
  players_waived    INTEGER NOT NULL DEFAULT 0,
  players_traded    INTEGER NOT NULL DEFAULT 0,
  contracts_updated INTEGER NOT NULL DEFAULT 0,
  transactions_seen INTEGER NOT NULL DEFAULT 0,
  warnings          TEXT NOT NULL DEFAULT ''
);

-- -----------------------------------------------------------------------------
-- 9. League Transactions Log (ESPN feed + automated roster diffs)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS transactions (
  id            TEXT PRIMARY KEY,
  occurred_at   TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('trade', 'signing', 'waiver', 'contract_update')),
  player_name   TEXT NOT NULL,
  from_team_id  TEXT,
  to_team_id    TEXT,
  salary_impact INTEGER NOT NULL DEFAULT 0,
  summary       TEXT NOT NULL,
  source        TEXT NOT NULL DEFAULT 'espn_public_api',
  FOREIGN KEY (from_team_id) REFERENCES teams(id) ON DELETE SET NULL,
  FOREIGN KEY (to_team_id) REFERENCES teams(id) ON DELETE SET NULL
);

-- -----------------------------------------------------------------------------
-- 10. Team Financial Snapshots (for day-over-day cap & payroll deltas)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS team_financial_snapshots (
  sync_id          TEXT NOT NULL,
  snapshot_date    TEXT NOT NULL,
  season           TEXT NOT NULL,
  team_id          TEXT NOT NULL,
  roster_count     INTEGER NOT NULL,
  active_payroll   INTEGER NOT NULL,
  cap_space        INTEGER NOT NULL,
  luxury_tax_bill  INTEGER NOT NULL,
  apron_status     TEXT NOT NULL,
  PRIMARY KEY (sync_id, season, team_id),
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- Indexes for Analytical Queries
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_players_team_id ON players(team_id);
CREATE INDEX IF NOT EXISTS idx_players_position ON players(position);
CREATE INDEX IF NOT EXISTS idx_players_tier ON players(tier);
CREATE INDEX IF NOT EXISTS idx_players_external_id ON players(external_id);
CREATE INDEX IF NOT EXISTS idx_contracts_expiring ON contracts(is_expiring);
CREATE INDEX IF NOT EXISTS idx_contracts_salary ON contracts(current_salary DESC);
CREATE INDEX IF NOT EXISTS idx_contracts_source ON contracts(data_source);
CREATE INDEX IF NOT EXISTS idx_teams_conference ON teams(conference);
CREATE INDEX IF NOT EXISTS idx_transactions_occurred ON transactions(occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
CREATE INDEX IF NOT EXISTS idx_snapshots_team_date ON team_financial_snapshots(team_id, snapshot_date DESC);

-- -----------------------------------------------------------------------------
-- Reusable Analytical Views
-- -----------------------------------------------------------------------------
CREATE VIEW IF NOT EXISTS v_player_contracts AS
SELECT
  p.id AS player_id,
  p.team_id,
  t.abbreviation AS team_abbreviation,
  t.city || ' ' || t.name AS team_name,
  t.conference,
  t.division,
  p.name AS player_name,
  p.jersey_number,
  p.position,
  p.age,
  p.experience_years,
  p.tier,
  p.estimated_market_value,
  p.notes AS player_notes,
  p.sort_order,
  p.external_id,
  p.last_synced_at,
  c.current_salary,
  c.next_salary,
  c.years_remaining,
  c.guaranteed_amount,
  c.contract_type,
  c.option_type,
  c.is_expiring,
  c.notes AS contract_notes,
  c.data_source,
  c.last_updated_at,
  (p.estimated_market_value - c.current_salary) AS surplus_value
FROM players p
JOIN teams t ON t.id = p.team_id
JOIN contracts c ON c.player_id = p.id;

CREATE VIEW IF NOT EXISTS v_team_payroll_totals AS
SELECT
  t.id AS team_id,
  t.abbreviation,
  t.city || ' ' || t.name AS team_name,
  t.conference,
  t.division,
  t.is_repeater_taxpayer,
  COUNT(p.id) AS roster_count,
  COALESCE(SUM(c.current_salary), 0) AS active_payroll,
  COALESCE(SUM(c.guaranteed_amount), 0) AS total_guaranteed,
  COALESCE(SUM(p.estimated_market_value), 0) AS total_market_value,
  COALESCE(SUM(p.estimated_market_value - c.current_salary), 0) AS net_surplus_value,
  COALESCE(SUM(CASE WHEN p.tier = 'Star' THEN c.current_salary ELSE 0 END), 0) AS star_spend,
  COALESCE(SUM(CASE WHEN p.tier = 'Starter' THEN c.current_salary ELSE 0 END), 0) AS starter_spend,
  COALESCE(SUM(CASE WHEN p.tier = 'Rotation' THEN c.current_salary ELSE 0 END), 0) AS rotation_spend,
  COALESCE(SUM(CASE WHEN p.tier = 'Developmental' THEN c.current_salary ELSE 0 END), 0) AS developmental_spend,
  COALESCE(SUM(CASE WHEN c.is_expiring = 1 THEN 1 ELSE 0 END), 0) AS expiring_count,
  COALESCE(SUM(CASE WHEN c.is_expiring = 1 THEN c.current_salary ELSE 0 END), 0) AS expiring_salary,
  ROUND(AVG(p.age), 1) AS avg_age
FROM teams t
LEFT JOIN players p ON p.team_id = t.id
LEFT JOIN contracts c ON c.player_id = p.id
GROUP BY t.id;
