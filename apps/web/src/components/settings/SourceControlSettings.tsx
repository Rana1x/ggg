import {
  ChevronDownIcon,
  CircleAlertIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  InfoIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  BackgroundActivitySettings,
  SourceControlProviderKind,
  SourceControlDiscoveryResult,
  SourceControlProviderAuth,
  SourceControlProviderDiscoveryItem,
  VcsDriverKind,
  VcsDiscoveryItem,
  WorktreeInfo,
} from "@t3tools/contracts";
import {
  getBackgroundActivityBaseProfile,
  getBackgroundActivityPresetSettings,
  resolveServerBackgroundActivitySettings,
} from "@t3tools/shared/backgroundActivitySettings";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";

import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useAtomCommand } from "../../state/use-atom-command";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { worktreeEnvironment } from "../../state/worktrees";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Collapsible, CollapsibleContent } from "../ui/collapsible";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Skeleton } from "../ui/skeleton";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Switch } from "../ui/switch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  AzureDevOpsIcon,
  BitbucketIcon,
  GitHubIcon,
  GitIcon,
  GitLabIcon,
  JujutsuIcon,
  type Icon,
} from "../Icons";
import { RedactedSensitiveText } from "./RedactedSensitiveText";
import { SourceControlWritingSettingsSection } from "./SourceControlWritingSettings";
import { SettingResetButton, SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const EMPTY_DISCOVERY_RESULT: SourceControlDiscoveryResult = {
  versionControlSystems: [],
  sourceControlProviders: [],
};

const SOURCE_CONTROL_PROVIDER_ICONS: Partial<Record<SourceControlProviderKind, Icon>> = {
  github: GitHubIcon,
  gitlab: GitLabIcon,
  "azure-devops": AzureDevOpsIcon,
  bitbucket: BitbucketIcon,
};

const VCS_ICONS: Partial<Record<VcsDriverKind, Icon>> = {
  git: GitIcon,
  jj: JujutsuIcon,
};

const SOURCE_CONTROL_SKELETON_ROWS = ["primary", "secondary"] as const;
const GIT_FETCH_INTERVAL_STEP_SECONDS = 5;
type BackgroundActivityOverridePatch = Partial<{
  [K in keyof BackgroundActivitySettings["overrides"]]:
    | BackgroundActivitySettings["overrides"][K]
    | undefined;
}>;

function durationToSeconds(duration: Duration.Duration): number {
  return Math.round(Duration.toMillis(duration) / 1_000);
}

function normalizeFetchIntervalSeconds(value: number | null): number {
  if (value === null || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.round(value));
}

function backgroundActivityOverrideSettings(
  current: BackgroundActivitySettings,
  overrides: BackgroundActivityOverridePatch,
) {
  const nextOverrides: BackgroundActivityOverridePatch = {
    ...current.overrides,
    ...overrides,
  };
  for (const [key, value] of Object.entries(nextOverrides)) {
    if (value === undefined) {
      delete nextOverrides[key as keyof typeof nextOverrides];
    }
  }
  return {
    backgroundActivity: {
      schemaVersion: 1 as const,
      profile: "custom" as const,
      baseProfile: getBackgroundActivityBaseProfile(current),
      overrides: nextOverrides as BackgroundActivitySettings["overrides"],
    },
  };
}

function BackgroundPolicyTooltip({ children }: { readonly children: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className="inline-flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
            aria-label="Background policy details"
          >
            <InfoIcon className="size-3.5" />
          </button>
        }
      />
      <TooltipPopup side="top" className="max-w-72">
        {children}
      </TooltipPopup>
    </Tooltip>
  );
}

function optionLabel(value: Option.Option<string>): string | null {
  return Option.getOrNull(value);
}

function isProviderDiscoveryItem(
  item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem,
): item is SourceControlProviderDiscoveryItem {
  return "auth" in item;
}

function isVcsNotReady(item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem): boolean {
  return !isProviderDiscoveryItem(item) && !item.implemented;
}

function authPresentation(auth: SourceControlProviderAuth): {
  readonly label: string;
  readonly badge: "warning" | null;
} {
  if (auth.status === "authenticated") {
    return { label: "Authenticated", badge: null };
  }
  if (auth.status === "unauthenticated") {
    return { label: "Not authenticated", badge: "warning" };
  }
  return { label: "Status unknown", badge: null };
}

function RedactedAccount(props: { readonly account: string | null }) {
  return (
    <RedactedSensitiveText
      value={props.account}
      ariaLabel="Toggle source control account visibility"
      revealTooltip="Click to reveal account"
      hideTooltip="Click to hide account"
    />
  );
}

function itemStatusDot(item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem): string {
  if (isVcsNotReady(item)) return "bg-muted-foreground/35";
  if (item.status !== "available") return "bg-warning";
  if (isProviderDiscoveryItem(item) && item.auth.status !== "authenticated") return "bg-warning";
  return "bg-success";
}

function SourceControlItemMark({
  item,
}: {
  readonly item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem;
}) {
  const dotClassName = itemStatusDot(item);
  const Icon = isProviderDiscoveryItem(item)
    ? SOURCE_CONTROL_PROVIDER_ICONS[item.kind]
    : VCS_ICONS[item.kind];

  if (!Icon) {
    return <span className={cn("size-2 shrink-0 rounded-full", dotClassName)} aria-hidden />;
  }

  return (
    <span className="relative inline-flex size-5 shrink-0 items-center justify-center">
      <Icon className="size-4.5 text-foreground/80" aria-hidden />
      <span
        className={cn(
          "pointer-events-none absolute -left-0.5 -top-0.5 size-2 rounded-full ring-2 ring-background",
          dotClassName,
        )}
        aria-hidden
      />
    </span>
  );
}

function itemSummary({
  item,
  auth,
  authAccount,
}: {
  readonly item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem;
  readonly auth: SourceControlProviderAuth | null;
  readonly authAccount: string | null;
}) {
  if (isVcsNotReady(item)) {
    return <span>Support for {item.label} is coming soon.</span>;
  }

  if (item.status !== "available") {
    return <span>Not available on this server: {item.installHint}</span>;
  }

  if (auth) {
    if (auth.status === "authenticated") {
      return (
        <>
          <span>Authenticated</span>
          {authAccount ? (
            <>
              <span aria-hidden>as</span>
              <RedactedAccount account={authAccount} />
            </>
          ) : null}
        </>
      );
    }

    if (!item.executable) {
      return <span>Available. {item.installHint}</span>;
    }

    if (auth.status === "unauthenticated") {
      return (
        <span>
          {item.label} is not authenticated on this server. Sign in or configure credentials using
          the <code className="rounded bg-muted px-1 py-px text-[11px]">{item.executable}</code>{" "}
          tool on the server host to enable change request features.
        </span>
      );
    }
    return (
      <span>
        Could not verify {item.label}. {item.installHint}
      </span>
    );
  }

  return <span>Available</span>;
}

function DiscoveryItemRow({
  item,
  children,
}: {
  readonly item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem;
  readonly children?: ReactNode;
}) {
  const version = optionLabel(item.version);
  const enabled = isProviderDiscoveryItem(item)
    ? item.status === "available" && item.auth.status === "authenticated"
    : item.status === "available" && item.implemented;
  const auth = isProviderDiscoveryItem(item) ? item.auth : null;
  const authStatus = auth ? authPresentation(auth) : null;
  const authAccount = auth ? optionLabel(auth.account) : null;
  const [isExpanded, setIsExpanded] = useState(false);
  const hasDetails = children !== undefined;

  return (
    <div
      className={cn(
        "rounded-xl transition-colors hover:bg-muted/20",
        isVcsNotReady(item) && "opacity-80",
      )}
    >
      <div className="px-3 py-3 sm:px-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SourceControlItemMark item={item} />
              <span className="truncate text-sm font-medium tracking-[-0.005em] text-foreground">
                {item.label}
              </span>
              {version ? <code className="text-xs text-muted-foreground">{version}</code> : null}
              {isVcsNotReady(item) ? (
                <Badge variant="warning" size="sm">
                  Coming Soon
                </Badge>
              ) : null}
              {authStatus?.badge ? (
                <Badge variant={authStatus.badge} size="sm">
                  {authStatus.label}
                </Badge>
              ) : null}
            </div>
            <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-[13px] leading-[1.45] text-muted-foreground/80">
              {itemSummary({ item, auth, authAccount })}
            </p>
          </div>
          <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
            {hasDetails ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setIsExpanded((open) => !open)}
                aria-expanded={isExpanded}
                aria-label={`Toggle ${item.label} details`}
              >
                <ChevronDownIcon
                  className={cn("size-3.5 transition-transform", isExpanded && "rotate-180")}
                />
              </Button>
            ) : null}
            {!isVcsNotReady(item) ? (
              <Switch checked={enabled} disabled aria-label={`${item.label} availability`} />
            ) : null}
          </div>
        </div>
      </div>

      {hasDetails ? (
        <Collapsible open={isExpanded} onOpenChange={setIsExpanded}>
          <CollapsibleContent>
            <div className="px-3 pb-4 pt-1 sm:px-4">{children}</div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}

function GitFetchIntervalSettings() {
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const automaticGitFetchIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.automaticGitFetchInterval,
  );
  const defaultAutomaticGitFetchIntervalSeconds = durationToSeconds(
    getBackgroundActivityPresetSettings(
      getBackgroundActivityBaseProfile(settings.backgroundActivity),
    ).automaticGitFetchInterval,
  );
  const canResetFetchInterval =
    automaticGitFetchIntervalSeconds !== defaultAutomaticGitFetchIntervalSeconds;

  return (
    <div className="grid gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 items-center gap-1">
            <span className="text-xs font-medium text-foreground">Fetch interval</span>
            <BackgroundPolicyTooltip>
              This interval is configured for Git only. The shared Background activity policy still
              decides whether Git refreshes may run when the timer fires. Custom intervals appear as
              Advanced in General settings.
            </BackgroundPolicyTooltip>
            <span
              className={cn(
                "inline-flex size-5 shrink-0 items-center justify-center transition-opacity",
                canResetFetchInterval ? "opacity-100" : "pointer-events-none opacity-0",
              )}
              aria-hidden={!canResetFetchInterval}
            >
              {canResetFetchInterval ? (
                <SettingResetButton
                  label="fetch interval"
                  onClick={() =>
                    updateSettings(
                      backgroundActivityOverrideSettings(settings.backgroundActivity, {
                        automaticGitFetchInterval: undefined,
                      }),
                    )
                  }
                />
              ) : null}
            </span>
          </div>
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
            Refresh remote branch status in the background. Set this to 0 seconds if Git credentials
            or security keys should only be prompted by explicit Git actions.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <NumberField
            value={automaticGitFetchIntervalSeconds}
            min={0}
            step={GIT_FETCH_INTERVAL_STEP_SECONDS}
            size="sm"
            className="w-32"
            onValueChange={(value) =>
              updateSettings(
                backgroundActivityOverrideSettings(settings.backgroundActivity, {
                  automaticGitFetchInterval: Duration.seconds(normalizeFetchIntervalSeconds(value)),
                }),
              )
            }
          >
            <NumberFieldGroup>
              <NumberFieldDecrement aria-label="Decrease fetch interval" />
              <NumberFieldInput aria-label="Automatic Git fetch interval in seconds" />
              <NumberFieldIncrement aria-label="Increase fetch interval" />
            </NumberFieldGroup>
          </NumberField>
          <span className="text-xs text-muted-foreground">seconds</span>
        </div>
      </div>
    </div>
  );
}

function SourceControlSectionSkeleton({
  title,
  headerAction,
}: {
  readonly title: string;
  readonly headerAction?: ReactNode;
}) {
  return (
    <SettingsSection title={title} headerAction={headerAction}>
      {SOURCE_CONTROL_SKELETON_ROWS.map((row) => (
        <div key={row} className="rounded-xl px-3 py-3 sm:px-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-2">
                <span className="relative inline-flex size-5 shrink-0 items-center justify-center">
                  <Skeleton className="size-4.5 rounded-md" />
                  <Skeleton
                    className="pointer-events-none absolute -left-0.5 -top-0.5 size-2 rounded-full ring-2 ring-background"
                    aria-hidden
                  />
                </span>
                <Skeleton className="h-4 w-28 rounded-full" />
                <Skeleton className="h-5 w-14 rounded-full" />
              </div>
              <Skeleton className="h-3 w-full max-w-xs rounded-full" />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Skeleton className="size-7 rounded-md" />
              <Skeleton className="h-5 w-9 rounded-full" />
            </div>
          </div>
        </div>
      ))}
    </SettingsSection>
  );
}

function EmptySourceControlDiscovery({
  error,
  isPending,
  onScan,
}: {
  readonly error: string | null;
  readonly isPending: boolean;
  readonly onScan: () => void;
}) {
  const hasError = error !== null;

  return (
    <SettingsSection id={searchableSetting("source-control").id} title="Server environment">
      <Empty className="min-h-88">
        <EmptyMedia variant="icon">
          <GitPullRequestIcon />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle>
            {hasError ? "Could not scan the server environment" : "Nothing detected yet"}
          </EmptyTitle>
          <EmptyDescription>
            {hasError
              ? error
              : "Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan."}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={onScan}
            disabled={isPending}
          >
            <RefreshCwIcon className={cn("size-3.5", isPending && "animate-spin")} />
            Scan
          </Button>
        </EmptyContent>
      </Empty>
    </SettingsSection>
  );
}

type WorktreeSurfaceProps = {
  readonly worktrees: ReadonlyArray<WorktreeInfo>;
  readonly onPrune: (worktree: WorktreeInfo) => void;
  readonly pendingPath: string | null;
};

function worktreeBlockerLabel(blocker: WorktreeInfo["pruneBlockers"][number]): string {
  switch (blocker) {
    case "active_thread":
      return "Active thread";
    case "dirty":
      return "Uncommitted changes";
    case "unpushed":
      return "Unpushed commits";
    case "status_unavailable":
      return "Status unavailable";
  }
}

function WorktreeStatus({ worktree }: { readonly worktree: WorktreeInfo }) {
  return (
    <span
      className={cn(
        "text-xs",
        worktree.safeToPrune ? "text-muted-foreground" : "text-warning-foreground",
      )}
    >
      {worktree.safeToPrune
        ? worktree.orphaned
          ? "Orphaned"
          : "Safe to prune"
        : worktree.pruneBlockers[0] === undefined
          ? "Needs attention"
          : worktreeBlockerLabel(worktree.pruneBlockers[0])}
    </span>
  );
}

function WorktreeAction({
  worktree,
  onPrune,
  pendingPath,
}: {
  readonly worktree: WorktreeInfo;
  readonly onPrune: (worktree: WorktreeInfo) => void;
  readonly pendingPath: string | null;
}) {
  if (!worktree.safeToPrune) return null;
  const isPending = pendingPath === worktree.path;
  return (
    <Button
      size="xs"
      variant="ghost"
      className="text-muted-foreground hover:text-destructive"
      onClick={() => onPrune(worktree)}
      disabled={pendingPath !== null}
      aria-label={`Prune ${worktree.branch ?? worktree.path}`}
    >
      <Trash2Icon className={cn("size-3.5", isPending && "animate-pulse")} />
      {isPending ? "Pruning" : "Prune"}
    </Button>
  );
}

function WorktreeEmptyState({ title = "No managed worktrees" }: { readonly title?: string }) {
  return (
    <Empty className="min-h-48 rounded-xl border border-dashed border-border/70 bg-muted/10">
      <EmptyMedia variant="icon">
        <GitBranchIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>
          Worktrees created for threads will appear here. Safe cleanup keeps branches and checkpoint
          history intact.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

type WorktreeCardGridProps = WorktreeSurfaceProps & {
  readonly inventoryError: string | null;
  readonly isPending: boolean;
  readonly pruneAfterDays: number | null;
  readonly deleteOrphanedImmediately: boolean;
  readonly canResetPruneAfterDays: boolean;
  readonly canResetDeleteOrphaned: boolean;
  readonly onPruneAfterDaysChange: (days: number | null) => void;
  readonly onDeleteOrphanedImmediatelyChange: (checked: boolean) => void;
  readonly onResetPruneAfterDays: () => void;
  readonly onResetDeleteOrphaned: () => void;
};

function WorktreeRetentionSelect({
  pruneAfterDays,
  onChange,
  className = "w-full sm:w-36",
}: {
  readonly pruneAfterDays: number | null;
  readonly onChange: (days: number | null) => void;
  readonly className?: string;
}) {
  const value = pruneAfterDays === null ? "never" : String(pruneAfterDays);
  return (
    <Select
      value={value}
      onValueChange={(nextValue) => onChange(nextValue === "never" ? null : Number(nextValue))}
    >
      <SelectTrigger className={className} aria-label="Automatic worktree cleanup">
        <SelectValue>{pruneAfterDays === null ? "Never" : `${pruneAfterDays} days`}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem hideIndicator value="never">
          Never
        </SelectItem>
        {[1, 7, 14, 30, 60, 90, 365].map((days) => (
          <SelectItem key={days} hideIndicator value={String(days)}>
            {days} {days === 1 ? "day" : "days"}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function WorktreeInventoryError({ error }: { readonly error: string | null }) {
  if (error === null) return null;
  return (
    <div className="flex items-start gap-2 text-xs leading-5 text-destructive">
      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
      <span>{error}</span>
    </div>
  );
}

function WorktreeLoadingRows() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-16 rounded-xl" />
      <Skeleton className="h-16 rounded-xl" />
    </div>
  );
}

function WorktreePolicyReset({
  visible,
  label,
  onClick,
}: {
  readonly visible: boolean;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return visible ? <SettingResetButton label={label} onClick={onClick} /> : null;
}

function WorktreeInlinePolicy({ props }: { readonly props: WorktreeCardGridProps }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
      <div className="flex items-center justify-between gap-3 sm:justify-start">
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          Auto-remove after
          <WorktreePolicyReset
            visible={props.canResetPruneAfterDays}
            label="automatic worktree cleanup"
            onClick={props.onResetPruneAfterDays}
          />
        </span>
        <WorktreeRetentionSelect
          pruneAfterDays={props.pruneAfterDays}
          onChange={props.onPruneAfterDaysChange}
          className="w-28"
        />
      </div>
      <div className="flex items-center justify-between gap-3 sm:justify-start">
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          Remove unlinked
          <WorktreePolicyReset
            visible={props.canResetDeleteOrphaned}
            label="orphaned worktree cleanup"
            onClick={props.onResetDeleteOrphaned}
          />
        </span>
        <Switch
          checked={props.deleteOrphanedImmediately}
          onCheckedChange={(checked) => props.onDeleteOrphanedImmediatelyChange(Boolean(checked))}
          aria-label="Delete orphaned worktrees immediately"
        />
      </div>
    </div>
  );
}

type WorktreeRowProps = {
  readonly worktree: WorktreeInfo;
  readonly onPrune: (worktree: WorktreeInfo) => void;
  readonly pendingPath: string | null;
};

function WorktreeBranch({ worktree }: { readonly worktree: WorktreeInfo }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground/70" />
      <span className="truncate text-sm font-medium">{worktree.branch ?? "Detached HEAD"}</span>
    </div>
  );
}

function WorktreeMetadata({ worktree }: { readonly worktree: WorktreeInfo }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
      <span className="min-w-0 max-w-full truncate" title={worktree.path}>
        {worktree.projectTitle}
      </span>
      {worktree.lastActivityAt ? (
        <>
          <span aria-hidden="true">·</span>
          <span>Used {formatRelativeTimeLabel(worktree.lastActivityAt)}</span>
        </>
      ) : null}
      {worktree.threads.length > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <span>
            {worktree.threads.length} thread{worktree.threads.length === 1 ? "" : "s"}
          </span>
        </>
      ) : null}
    </div>
  );
}

function WorktreeRemovalState({ worktree }: { readonly worktree: WorktreeInfo }) {
  return worktree.safeToPrune ? (
    <span className="text-xs text-muted-foreground">Safe to remove</span>
  ) : (
    <WorktreeStatus worktree={worktree} />
  );
}

function WorktreeCard({ worktree, onPrune, pendingPath }: WorktreeRowProps) {
  return (
    <div className="flex min-h-28 flex-col rounded-xl border border-border/60 bg-card/25 p-3">
      <WorktreeBranch worktree={worktree} />
      <div className="mt-1 pl-5.5">
        <WorktreeMetadata worktree={worktree} />
      </div>
      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        <WorktreeRemovalState worktree={worktree} />
        <WorktreeAction worktree={worktree} onPrune={onPrune} pendingPath={pendingPath} />
      </div>
    </div>
  );
}

function WorktreeCardGroup({
  title,
  description,
  worktrees,
  onPrune,
  pendingPath,
}: WorktreeSurfaceProps & {
  readonly title: string;
  readonly description: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-0.5 px-1 sm:flex-row sm:items-baseline sm:justify-between">
        <h4 className="text-sm font-medium">
          {title} · {worktrees.length}
        </h4>
        <p className="text-[11px] text-muted-foreground">{description}</p>
      </div>
      {worktrees.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border/60 px-4 py-8 text-center text-xs text-muted-foreground">
          Nothing here
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {worktrees.map((worktree) => (
            <WorktreeCard
              key={worktree.path}
              worktree={worktree}
              onPrune={onPrune}
              pendingPath={pendingPath}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function WorktreeLedgerGroups({ worktrees, onPrune, pendingPath }: WorktreeSurfaceProps) {
  const removable = worktrees.filter((worktree) => worktree.safeToPrune);
  const blocked = worktrees.filter((worktree) => !worktree.safeToPrune);

  return (
    <div className="space-y-3">
      <WorktreeCardGroup
        title="Needs attention"
        description="Active threads, local changes, or unpushed commits."
        worktrees={blocked}
        onPrune={onPrune}
        pendingPath={pendingPath}
      />
      <WorktreeCardGroup
        title="Safe to remove"
        description="No active threads or local work."
        worktrees={removable}
        onPrune={onPrune}
        pendingPath={pendingPath}
      />
    </div>
  );
}

function WorktreeCardGrid(props: WorktreeCardGridProps) {
  return (
    <div className="mx-3 space-y-4 sm:mx-4">
      <div className="flex flex-col gap-3 px-1 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-sm text-xs text-muted-foreground">
          T3 Code only removes worktrees without active threads, local changes, or unpushed commits.
        </p>
        <WorktreeInlinePolicy props={props} />
      </div>
      <WorktreeInventoryError error={props.inventoryError} />
      {props.isPending ? (
        <WorktreeLoadingRows />
      ) : props.worktrees.length === 0 ? (
        <WorktreeEmptyState />
      ) : (
        <WorktreeLedgerGroups {...props} />
      )}
    </div>
  );
}

function WorktreePruneConfirmation({
  open,
  worktree,
  onOpenChange,
  onOpenChangeComplete,
  onConfirm,
}: {
  readonly open: boolean;
  readonly worktree: WorktreeInfo | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenChangeComplete: (open: boolean) => void;
  readonly onConfirm: () => void;
}) {
  const branch = worktree?.branch ?? "Detached HEAD";

  return (
    <AlertDialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {branch}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the worktree checkout. The local branch and checkpoint refs will be kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
          <Button variant="destructive" onClick={onConfirm}>
            Remove worktree
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function WorktreeManagementSection() {
  const environmentId = usePrimaryEnvironment()?.environmentId ?? null;
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const inventory = useEnvironmentQuery(
    environmentId === null ? null : worktreeEnvironment.list({ environmentId, input: {} }),
  );
  const inventoryChanges = useEnvironmentQuery(
    environmentId === null ? null : worktreeEnvironment.changes({ environmentId, input: {} }),
  );
  const pruneWorktrees = useAtomCommand(worktreeEnvironment.prune, {
    label: "prune worktrees",
  });
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [pruneCandidate, setPruneCandidate] = useState<WorktreeInfo | null>(null);
  const [pruneDialogOpen, setPruneDialogOpen] = useState(false);
  const worktrees = inventory.data?.worktrees ?? [];
  const defaults = DEFAULT_UNIFIED_SETTINGS.worktrees;
  const observedInventoryRevision = useRef<number | null>(null);

  useEffect(() => {
    const revision = inventoryChanges.data?.revision;
    if (revision === undefined || observedInventoryRevision.current === revision) return;
    observedInventoryRevision.current = revision;
    inventory.refresh();
  }, [inventory.refresh, inventoryChanges.data?.revision]);

  const handlePrune = (worktree: WorktreeInfo) => {
    if (!worktree.safeToPrune || environmentId === null || pendingPath !== null) return;
    setPruneCandidate(worktree);
    setPruneDialogOpen(true);
  };

  const handleConfirmPrune = () => {
    if (pruneCandidate === null || environmentId === null || pendingPath !== null) return;
    const worktree = pruneCandidate;
    setPendingPath(worktree.path);
    setPruneDialogOpen(false);
    void pruneWorktrees({ environmentId, input: { paths: [worktree.path] } }).finally(() => {
      setPendingPath(null);
    });
  };

  const pruneAfterDays = settings.worktrees.autoPruneAfterDays;
  const deleteOrphanedImmediately = settings.worktrees.deleteOrphanedImmediately;
  const isInitialInventoryPending = inventory.isPending && inventory.data === null;
  const handlePruneAfterDaysChange = (days: number | null) => {
    updateSettings({ worktrees: { autoPruneAfterDays: days } });
  };
  const handleDeleteOrphanedImmediatelyChange = (checked: boolean) => {
    updateSettings({ worktrees: { deleteOrphanedImmediately: checked } });
  };
  const cardGridProps: WorktreeCardGridProps = {
    worktrees,
    onPrune: handlePrune,
    pendingPath,
    inventoryError: inventory.error ?? null,
    isPending: isInitialInventoryPending,
    pruneAfterDays,
    deleteOrphanedImmediately,
    canResetPruneAfterDays: pruneAfterDays !== defaults.autoPruneAfterDays,
    canResetDeleteOrphaned: deleteOrphanedImmediately !== defaults.deleteOrphanedImmediately,
    onPruneAfterDaysChange: handlePruneAfterDaysChange,
    onDeleteOrphanedImmediatelyChange: handleDeleteOrphanedImmediatelyChange,
    onResetPruneAfterDays: () =>
      updateSettings({ worktrees: { autoPruneAfterDays: defaults.autoPruneAfterDays } }),
    onResetDeleteOrphaned: () =>
      updateSettings({
        worktrees: { deleteOrphanedImmediately: defaults.deleteOrphanedImmediately },
      }),
  };

  return (
    <>
      <SettingsSection
        id={searchableSetting("worktrees").id}
        title="Worktrees"
        icon={<GitBranchIcon className="size-4 text-muted-foreground" />}
        headerAction={
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className="size-5 rounded-sm p-0 text-muted-foreground hover:text-foreground"
                  onClick={() => inventory.refresh()}
                  disabled={inventory.isPending}
                  aria-label="Refresh worktree inventory"
                >
                  <RefreshCwIcon className={cn("size-3", inventory.isPending && "animate-spin")} />
                </Button>
              }
            />
            <TooltipPopup side="top">Refresh worktree inventory</TooltipPopup>
          </Tooltip>
        }
      >
        <WorktreeCardGrid {...cardGridProps} />
      </SettingsSection>
      <WorktreePruneConfirmation
        open={pruneDialogOpen}
        worktree={pruneCandidate}
        onOpenChange={setPruneDialogOpen}
        onOpenChangeComplete={(open) => {
          if (!open) setPruneCandidate(null);
        }}
        onConfirm={handleConfirmPrune}
      />
    </>
  );
}

export function SourceControlSettingsPanel() {
  const environmentId = usePrimaryEnvironment()?.environmentId ?? null;
  const discovery = useEnvironmentQuery(
    environmentId === null
      ? null
      : sourceControlEnvironment.discovery({
          environmentId,
          input: {},
        }),
  );
  const result = discovery.data ?? EMPTY_DISCOVERY_RESULT;
  const hasVersionControlSystems = result.versionControlSystems.length > 0;
  const hasDiscoveryItems = hasVersionControlSystems || result.sourceControlProviders.length > 0;
  const isInitialScanPending = discovery.isPending && discovery.data === null;
  const handleScan = () => {
    discovery.refresh();
  };
  const scanButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            className="size-5 rounded-sm p-0 text-muted-foreground hover:text-foreground"
            onClick={handleScan}
            disabled={discovery.isPending}
            aria-label="Rescan server environment"
          >
            <RefreshCwIcon className={cn("size-3", discovery.isPending && "animate-spin")} />
          </Button>
        }
      />
      <TooltipPopup side="top">Rescan Git and hosting integrations</TooltipPopup>
    </Tooltip>
  );

  return (
    <SettingsPageContainer>
      {isInitialScanPending ? (
        <>
          <SourceControlSectionSkeleton title="Version Control" headerAction={scanButton} />
          <SourceControlSectionSkeleton title="Source Control Providers" />
        </>
      ) : hasDiscoveryItems ? (
        <>
          {hasVersionControlSystems ? (
            <SettingsSection
              id={searchableSetting("source-control").id}
              title="Version Control"
              headerAction={scanButton}
            >
              {result.versionControlSystems.map((item) => (
                <DiscoveryItemRow key={`vcs:${item.kind}`} item={item}>
                  {item.kind === "git" ? <GitFetchIntervalSettings /> : undefined}
                </DiscoveryItemRow>
              ))}
            </SettingsSection>
          ) : null}

          {result.sourceControlProviders.length > 0 ? (
            <SettingsSection
              id={hasVersionControlSystems ? undefined : searchableSetting("source-control").id}
              title="Source Control Providers"
              headerAction={hasVersionControlSystems ? null : scanButton}
            >
              {result.sourceControlProviders.map((item) => (
                <DiscoveryItemRow key={`provider:${item.kind}`} item={item} />
              ))}
            </SettingsSection>
          ) : null}
        </>
      ) : (
        <EmptySourceControlDiscovery
          error={discovery.error}
          isPending={discovery.isPending}
          onScan={handleScan}
        />
      )}

      <WorktreeManagementSection />
      {environmentId !== null ? <SourceControlWritingSettingsSection /> : null}
    </SettingsPageContainer>
  );
}
