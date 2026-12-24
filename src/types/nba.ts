export type SeasonYear = '2024-25' | '2025-26' | '2026-27' | '2027-28';

export type Conference = 'Eastern' | 'Western';

export type Division = 
  | 'Atlantic' 
  | 'Central' 
  | 'Southeast' 
  | 'Northwest' 
  | 'Pacific' 
  | 'Southwest';

export type RosterTier = 'Star' | 'Starter' | 'Rotation' | 'Developmental';

export type Position = 'PG' | 'SG' | 'SF' | 'PF' | 'C' | 'G' | 'F';

export type ContractOption = 'None' | 'Player Option' | 'Team Option' | 'Early Termination' | 'Non-Guaranteed' | 'Partially Guaranteed' | 'Two-Way' | 'Dead Money';

export type FinancialStatus = 'Under Cap' | 'Over Cap / Below Tax' | 'In Luxury Tax' | 'First Apron' | 'Second Apron';

export interface CapRules {
  season: SeasonYear;
  salaryCap: number;
  minimumFloor: number;
  luxuryTax: number;
  firstApron: number;
  secondApron: number;
  nonTaxpayerMle: number;
  taxpayerMle: number;
  biAnnualException: number;
  minimumSalary: number;
  notes: string;
}

export type ContractDataSource = 'verified_api' | 'seeded_baseline' | 'estimated_cba';

export type TransactionType = 'trade' | 'signing' | 'waiver' | 'contract_update';

export interface PlayerContract {
  currentSalary: number; // in USD
  nextSalary?: number;
  yearsRemaining: number;
  guaranteedAmount: number;
  contractType: 'Supermax' | 'Max' | 'Bird Exception' | 'Mid-Level' | 'Bi-Annual' | 'Rookie Scale' | 'Veteran Minimum' | 'Two-Way' | 'Dead Money' | 'Cap Space';
  optionType: ContractOption;
  isExpiring: boolean;
  notes?: string;
  dataSource?: ContractDataSource;
  lastUpdatedAt?: string;
}

export interface Player {
  id: string;
  name: string;
  jerseyNumber: string;
  position: Position;
  age: number;
  experienceYears: number;
  contract: PlayerContract;
  estimatedMarketValue: number; // in USD based on analytics/wins contribution
  tier: RosterTier;
  avatarUrl?: string;
  notes?: string;
  externalId?: string;
  lastSyncedAt?: string;
}

export interface Team {
  id: string;
  name: string;
  city: string;
  abbreviation: string;
  conference: Conference;
  division: Division;
  primaryColor: string;
  secondaryColor: string;
  roster: Player[];
  isRepeaterTaxpayer?: boolean;
}

export interface TeamFinancialSummary {
  teamId: string;
  activePayroll: number;
  deadCap: number;
  totalCapAllocations: number;
  capSpace: number; // positive = room below cap, negative = over cap
  taxRoom: number; // positive = below tax, negative = in tax
  estimatedTaxBill: number;
  firstApronRoom: number; // positive = below apron, negative = above
  secondApronRoom: number; // positive = below apron, negative = above
  financialStatus: FinancialStatus;
  starSpend: number;
  starterSpend: number;
  rotationSpend: number;
  developmentalSpend: number;
  totalMarketValue: number;
  netSurplusValue: number; // totalMarketValue - activePayroll
  surplusRatio: number; // totalMarketValue / activePayroll
}

export interface FreeAgentCandidate {
  id: string;
  name: string;
  position: Position;
  age: number;
  previousTeam: string;
  projectedAnnualSalary: number;
  projectedYears: number;
  tier: RosterTier;
  estimatedMarketValue: number;
  contractType: PlayerContract['contractType'];
  optionType: ContractOption;
}

export interface SavedScenario {
  id: string;
  name: string;
  description: string;
  baseTeamId: string;
  season: SeasonYear;
  createdAt: string;
  modifiedRoster: Player[];
  summary: TeamFinancialSummary;
}

export interface TaxBracket {
  min: number;
  max: number | null;
  standardRate: number;
  repeaterRate: number;
}

export interface ApronRestrictions {
  firstApron: string[];
  secondApron: string[];
}

export interface ExpiringCohortRow {
  teamId: string;
  abbreviation: string;
  teamName: string;
  conference: Conference;
  rosterCount: number;
  expiringCount: number;
  expiringSalary: number;
  activePayroll: number;
  expiringPctOfPayroll: number;
}

export interface PositionalSpendRow {
  position: Position;
  playerCount: number;
  totalSpend: number;
  avgSalary: number;
  avgAge: number;
  totalMarketValue: number;
  netSurplus: number;
  pctOfLeaguePayroll: number;
}

export interface RepeaterTaxExposureRow {
  teamId: string;
  abbreviation: string;
  teamName: string;
  conference: Conference;
  activePayroll: number;
  luxuryTaxLine: number;
  taxOverage: number;
  isRepeaterTaxpayer: boolean;
  taxTier: string;
}

export interface ContractValueRankingRow {
  playerId: string;
  playerName: string;
  teamId: string;
  teamAbbreviation: string;
  teamName: string;
  position: Position;
  age: number;
  tier: RosterTier;
  contractType: PlayerContract['contractType'];
  currentSalary: number;
  estimatedMarketValue: number;
  surplusValue: number;
}

export interface SyncRunRecord {
  id: string;
  syncedAt: string;
  mode: 'rosters_and_contracts' | 'rosters_only' | 'baseline_only';
  rosterSource: string;
  contractSource: string;
  season: string;
  teamsUpdated: number;
  playersAdded: number;
  playersWaived: number;
  playersTraded: number;
  contractsUpdated: number;
  transactionsSeen: number;
  warnings: string;
}

export interface TransactionRecord {
  id: string;
  occurredAt: string;
  type: TransactionType;
  playerName: string;
  fromTeamId: string | null;
  fromTeamAbbreviation: string | null;
  fromTeamName: string | null;
  toTeamId: string | null;
  toTeamAbbreviation: string | null;
  toTeamName: string | null;
  salaryImpact: number;
  summary: string;
  source: string;
}

export interface TeamFinancialDelta {
  season: SeasonYear;
  teamId: string;
  latestSnapshotDate: string;
  previousSnapshotDate: string | null;
  latestPayroll: number;
  previousPayroll: number;
  payrollDelta: number;
  capSpaceDelta: number;
  taxBillDelta: number;
  rosterCountDelta: number;
  previousApronStatus: FinancialStatus | null;
  latestApronStatus: FinancialStatus;
}

export interface DashboardMeta {
  source: string;
  generatedAt: string;
  queryCount: number;
  counts: {
    cbaSeasons: number;
    taxBrackets: number;
    apronRestrictions: number;
    teams: number;
    playersAndContracts: number;
    freeAgents: number;
    transactions?: number;
  };
  provenanceCounts?: {
    verifiedApi: number;
    seededBaseline: number;
    estimatedCba: number;
  };
  latestSync?: SyncRunRecord | null;
}

export interface DashboardInsights {
  expiringContractCohorts: ExpiringCohortRow[];
  positionalSpendDistribution: PositionalSpendRow[];
  repeaterTaxExposure: RepeaterTaxExposureRow[];
  topValueSteals: ContractValueRankingRow[];
  topCapAnchors: ContractValueRankingRow[];
  financialDeltasBySeason?: Record<string, TeamFinancialDelta[]>;
}

export interface DashboardData {
  meta: DashboardMeta;
  cbaRulesBySeason: Record<SeasonYear, CapRules>;
  taxBrackets: TaxBracket[];
  apronRestrictions: ApronRestrictions;
  teams: Team[];
  freeAgents: FreeAgentCandidate[];
  syncRuns?: SyncRunRecord[];
  transactions?: TransactionRecord[];
  insights: DashboardInsights;
}
