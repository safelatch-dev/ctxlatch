export type HostId = "antigravity" | "claude-code" | "cursor" | "codex" | "copilot" | "shared";

export type ItemScope = "global" | "workspace" | "plugin";

export type LoadMode = "always_on" | "glob_scoped" | "on_demand" | "disabled";

export type TokenSource = "exact-file" | "host-cache" | "probed-cache" | "catalog-benchmark" | "heuristic";

export type FindingSeverity = "high" | "medium" | "low" | "info";

export type FindingTrack = "health" | "diet";

export type HealthGrade = "A" | "B" | "C" | "D" | "F";

export interface FrontmatterParseResult {
  hasFrontmatter: boolean;
  data: Record<string, string | boolean | string[]>;
  body: string;
  bodyStartLine: number;
  errors: Array<{ message: string; line: number }>;
  globsIsArray: boolean;
}

export interface DiscoveredRuleOrSkill {
  id: string;
  kind: "rule" | "skill";
  name: string;
  host: HostId;
  scope: ItemScope;
  pluginName?: string;
  filePath: string;
  relPath: string;
  content: string;
  sizeBytes: number;
  loadMode: LoadMode;
  turn0Tokens: number;
  deferredTokens: number;
  globs?: string;
  frontmatter: FrontmatterParseResult;
  contentHash: string;
}

export interface DiscoveredMcpServer {
  id: string;
  name: string;
  serverKey: string;
  host: HostId;
  scope: ItemScope;
  pluginName?: string;
  configPath: string;
  relConfigPath: string;
  transport: "stdio" | "http" | "sse" | "unknown";
  command?: string;
  args?: string[];
  url?: string;
  disabled: boolean;
  eagerToolsCount: number;
  lazyToolsCount: number;
  toolCount: number;
  turn0Tokens: number;
  deferredTokens: number;
  tokenSource: TokenSource;
  matchedCatalogKey?: string;
  probeEligible: boolean;
}

export interface ConfigParseIssue {
  host: HostId;
  scope: ItemScope;
  filePath: string;
  relPath: string;
  message: string;
  line: number;
}

export interface DiscoveryResult {
  workspaceRoot: string;
  homeDir: string;
  workspaceOnly: boolean;
  rules: DiscoveredRuleOrSkill[];
  skills: DiscoveredRuleOrSkill[];
  mcpServers: DiscoveredMcpServer[];
  configIssues: ConfigParseIssue[];
  hostsDetected: HostId[];
}

export interface Finding {
  ruleId: string;
  track: FindingTrack;
  severity: FindingSeverity;
  penalty: number;
  reclaimableTokens?: number;
  host: HostId;
  file: string;
  relFile: string;
  line?: number;
  message: string;
  suggestion?: string;
  canAutoSlim?: boolean;
  targetId?: string;
}

export interface HostBreakdown {
  host: HostId;
  turn0Tokens: number;
  deferredTokens: number;
  reclaimableTokens: number;
  rulesCount: number;
  skillsCount: number;
  mcpServersCount: number;
  eagerToolCount: number;
}

export interface LeaderboardEntry {
  id: string;
  label: string;
  kind: "mcp-server" | "rule" | "skill";
  host: HostId;
  scope: ItemScope;
  loadMode: LoadMode;
  turn0Tokens: number;
  deferredTokens: number;
  reclaimableTokens: number;
  tokenSource: TokenSource;
  file: string;
  relFile: string;
  canAutoSlim: boolean;
}

export interface WorkspaceProfileSpec {
  description?: string;
  disableMcpServers?: string[];
  enableMcpServers?: string[];
  disableRuleFiles?: string[];
}

export interface CtxLatchConfig {
  maxStartupTokens?: number;
  activeProfile?: string;
  profiles: Record<string, WorkspaceProfileSpec>;
  ignoreRules: string[];
  ignorePaths: string[];
}

export interface XRayReport {
  version: string;
  generatedAt: string;
  workspaceRoot: string;
  workspaceOnly: boolean;
  hostsDetected: HostId[];
  activeProfile?: string;
  availableProfiles: string[];
  totals: {
    turn0Tokens: number;
    deferredTokens: number;
    reclaimableTokens: number;
    reclaimablePercent: number;
    rulesTokens: number;
    skillsTurn0Tokens: number;
    mcpTokens: number;
    eagerToolCount: number;
    rulesCount: number;
    skillsCount: number;
    mcpServersCount: number;
  };
  health: {
    score: number;
    grade: HealthGrade;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    dietTipsCount: number;
  };
  byHost: HostBreakdown[];
  leaderboard: LeaderboardEntry[];
  findings: Finding[];
  rules: Array<Omit<DiscoveredRuleOrSkill, "content">>;
  skills: Array<Omit<DiscoveredRuleOrSkill, "content">>;
  mcpServers: DiscoveredMcpServer[];
}

export interface BackupEntry {
  id: string;
  createdAt: string;
  workspaceRoot: string;
  action: string;
  summary: string;
  files: Array<{
    absPath: string;
    relPath: string;
    existed: boolean;
    sha256?: string;
    blobFile?: string;
  }>;
}
