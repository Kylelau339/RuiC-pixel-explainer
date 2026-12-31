/**
 * Invite reward program config (Admin-selected active type + ladder flags).
 * File: /opt/cachedeep/config/invite-program.json (mounted; no reboot).
 * History is frozen on grant — switching type does not rewrite past cards.
 *
 * API-202: ladder fields frozen — successMinDeep=30, hitCardEnabled=false.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const REWARD_CACHE_HIT_FREE_3D = "cache_hit_free_3d";
export const REWARD_REBATE_5 = "rebate_5";
export const REWARD_REBATE_COMMISSION = "rebate_commission";

export function defaultInviteProgram() {
  return {
    activeType: REWARD_REBATE_COMMISSION,
    // Legacy min (kept for old card helpers); ladder success uses successMinDeep.
    minTopupDeep: 30,
    minTopupUsd: 3,
    unusedExpiresDays: 180,
    activeWindowDays: 3,
    rebatePercent: 5,
    rebateMinClaimDeep: 0.01,
    rebateHoldHours: 0,
    rebateIncludePasses: true,
    rebateCapPerInviteeDeep: 0,
    rebateDurationDays: 0,
    rebateInviteeBonusDeep: 0,
    inviteeBonusDeep: 5,
    firstTopupBonusDeep: 10,
    // Ladder (frozen OpenAPI)
    successMinDeep: 30,
    perFriendInviterDeep: 5,
    perFriendInviteeDeep: 5,
    tiers: { "3": 10, "5": 20, "10": 50 },
    hitCardEnabled: false,
    rewardsEnabled: true,
    dailySuccessCapPerInviter: 5,
    organicFirstTopupBonusEnabled: true,
    // Agent4/5 feature flags
    inviteLadderUiEnabled: true,
    grayscalePercent: 100,
    updated_at: null,
  };
}

export function inviteProgramPath() {
  return (
    process.env.CD_INVITE_PROGRAM_PATH ||
    "/opt/cachedeep/config/invite-program.json"
  );
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

export function normalizeInviteProgram(raw) {
  const base = defaultInviteProgram();
  const type =
    raw?.activeType === REWARD_REBATE_COMMISSION
      ? REWARD_REBATE_COMMISSION
      : raw?.activeType === REWARD_REBATE_5
        ? REWARD_REBATE_5
        : REWARD_CACHE_HIT_FREE_3D;
  const minDeep = Number(raw?.minTopupDeep);
  const successMin = Number(raw?.successMinDeep ?? raw?.minTopupDeep);
  const minUsd = Number(raw?.minTopupUsd);
  const unused = Number(raw?.unusedExpiresDays);
  const windowDays = Number(raw?.activeWindowDays);
  const rebate = Number(raw?.rebatePercent);
  const inviteeBonus = Number(
    raw?.perFriendInviteeDeep ?? raw?.inviteeBonusDeep
  );
  const inviterBonus = Number(raw?.perFriendInviterDeep);
  const firstBonus = Number(raw?.firstTopupBonusDeep);
  const dailyCap = Number(raw?.dailySuccessCapPerInviter);
  const tiersRaw = raw?.tiers && typeof raw.tiers === "object" ? raw.tiers : {};
  return {
    activeType: type,
    minTopupDeep:
      Number.isFinite(successMin) && successMin > 0
        ? successMin
        : Number.isFinite(minDeep) && minDeep > 0
          ? minDeep
          : base.minTopupDeep,
    minTopupUsd:
      Number.isFinite(minUsd) && minUsd > 0
        ? minUsd
        : (Number.isFinite(successMin) && successMin > 0
            ? successMin
            : base.successMinDeep) * 0.1,
    unusedExpiresDays:
      Number.isFinite(unused) && unused > 0
        ? unused
        : base.unusedExpiresDays,
    activeWindowDays:
      Number.isFinite(windowDays) && windowDays > 0
        ? windowDays
        : base.activeWindowDays,
    rebatePercent:
      Number.isFinite(rebate) && rebate >= 0 && rebate <= 50 ? rebate : base.rebatePercent,
    rebateMinClaimDeep: (() => {
      const n = Number(raw?.rebateMinClaimDeep);
      return Number.isFinite(n) && n >= 0.01 && n <= 1000 ? n : base.rebateMinClaimDeep;
    })(),
    rebateHoldHours: (() => {
      const n = Number(raw?.rebateHoldHours);
      return Number.isFinite(n) && n >= 0 && n <= 720 ? n : base.rebateHoldHours;
    })(),
    rebateIncludePasses: raw?.rebateIncludePasses === false ? false : true,
    rebateCapPerInviteeDeep: (() => {
      const n = Number(raw?.rebateCapPerInviteeDeep);
      return Number.isFinite(n) && n >= 0 && n <= 100000 ? n : base.rebateCapPerInviteeDeep;
    })(),
    rebateDurationDays: (() => {
      const n = Number(raw?.rebateDurationDays);
      return Number.isFinite(n) && n >= 0 && n <= 3650 ? n : base.rebateDurationDays;
    })(),
    rebateInviteeBonusDeep: (() => {
      const n = Number(raw?.rebateInviteeBonusDeep);
      return Number.isFinite(n) && n >= 0 && n <= 1000 ? n : base.rebateInviteeBonusDeep;
    })(),
    inviteeBonusDeep:
      Number.isFinite(inviteeBonus) && inviteeBonus > 0
        ? inviteeBonus
        : base.inviteeBonusDeep,
    firstTopupBonusDeep:
      Number.isFinite(firstBonus) && firstBonus > 0
        ? firstBonus
        : base.firstTopupBonusDeep,
    successMinDeep: 30,
    perFriendInviterDeep:
      Number.isFinite(inviterBonus) && inviterBonus > 0
        ? inviterBonus
        : base.perFriendInviterDeep,
    perFriendInviteeDeep:
      Number.isFinite(inviteeBonus) && inviteeBonus > 0
        ? inviteeBonus
        : base.perFriendInviteeDeep,
    tiers: {
      "3": Number(tiersRaw["3"] ?? tiersRaw[3]) || 10,
      "5": Number(tiersRaw["5"] ?? tiersRaw[5]) || 20,
      "10": Number(tiersRaw["10"] ?? tiersRaw[10]) || 50,
    },
    // Kyle D3 — always false from day zero
    hitCardEnabled: false,
    rewardsEnabled: raw?.rewardsEnabled === false ? false : true,
    dailySuccessCapPerInviter:
      Number.isFinite(dailyCap) && dailyCap >= 1
        ? dailyCap
        : base.dailySuccessCapPerInviter,
    organicFirstTopupBonusEnabled:
      raw?.organicFirstTopupBonusEnabled === false ? false : true,
    inviteLadderUiEnabled: raw?.inviteLadderUiEnabled === false ? false : true,
    grayscalePercent: (() => {
      const g = Number(raw?.grayscalePercent);
      return Number.isFinite(g) && g >= 0 && g <= 100 ? g : 100;
    })(),
    updated_at: raw?.updated_at || null,
  };
}

export function readInviteProgram() {
  const file = inviteProgramPath();
  const base = defaultInviteProgram();
  try {
    if (!fs.existsSync(file)) {
      writeInviteProgram(base);
      return { ...base };
    }
    return normalizeInviteProgram(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (e) {
    return {
      ...base,
      read_error: e.message,
    };
  }
}

export function writeInviteProgram(cfg) {
  const file = inviteProgramPath();
  ensureDir(file);
  const next = normalizeInviteProgram(cfg);
  next.updated_at = new Date().toISOString();
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
  return next;
}

export function mergeInviteProgram(partial) {
  const cur = readInviteProgram();
  const incoming = { ...(partial || {}) };
  // Refuse enabling hit cards via Admin (Kyle D3)
  if (Object.prototype.hasOwnProperty.call(incoming, "hitCardEnabled")) {
    incoming.hitCardEnabled = false;
  }
  return writeInviteProgram({
    ...cur,
    ...incoming,
  });
}
