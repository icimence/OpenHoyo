import { invoke } from "@tauri-apps/api/core";
import type { Change, Plan, Target } from "./cultivation-model";

// 与 src-tauri/src/commands.rs 中的 DTO 一一对应
export interface GameRoleDto {
  game_uid: string;
  nickname: string;
  level: number;
  region: string;
  region_name: string;
  game_biz: string;
  /** 游戏内头像 URL（我的角色刷新时回填，空则无） */
  avatar: string | null;
}

export interface UserDto {
  id: number;
  aid: string;
  mid: string;
  is_oversea: boolean;
  nickname: string | null;
  uid: string | null;
  avatar: string | null;
  region_name: string | null;
  game_roles: GameRoleDto[];
  cookie_token_updated_at: number;
  fingerprint_updated_at: number;
}

export interface QrCreateDto {
  ticket: string;
  svg: string;
}

export interface QrPollDto {
  status: "Init" | "Scanned" | "Confirmed" | "Expired";
  user: UserDto | null;
}

/** 极验风控参数（触发时需先完成人机验证） */
export interface CaptchaRisk {
  session_id: string;
  gt: string;
  challenge: string;
}

/** 发送验证码结果：已发送 / 触发极验风控 */
export type CaptchaSendDto =
  | { status: "sent"; action_type: string; countdown: number }
  | ({ status: "risk" } & CaptchaRisk);

/** 验证码登录结果：登录成功 / 触发极验风控 */
export type CaptchaLoginDto =
  | { status: "ok"; user: UserDto }
  | ({ status: "risk" } & CaptchaRisk);

/** 我的角色：index + list + detail 三段原始数据（前端组装视图） */
export interface AvatarPropertyDto {
  index: PlayerIndexData;
  cultivation?: {
    id: number;
    element_attr_id: number;
    level_current: number;
    promote_level: number;
    skill_list: { group_id: number; level_current: number }[];
  }[];
  list: { list: CharacterListItem[] };
  detail: {
    list: DetailedCharacter[];
    /** 属性类型 → 官方名称与图标（act-webstatic） */
    property_map?: Record<string, { name: string; icon: string; property_type: number }>;
  };
}

/** character/detail 的面板属性：base 为白字，add 为绿字，final 为合计 */
export interface PanelProperty {
  property_type: number;
  base: string;
  add: string;
  final: string;
}

export interface PlayerIndexData {
  stats?: Record<string, number>;
  avatars: IndexAvatar[];
  role?: { nickname?: string; level?: number; game_head_icon?: string };
}

export interface IndexAvatar {
  id: number;
  name: string;
  element: string;
  fetter: number;
  level: string;
  rarity: number;
  actived_constellation_num: number;
  image?: string;
  card_image?: string;
  icon?: string;
  side_icon?: string;
}

export interface CharacterListItem {
  id: number;
  name: string;
  element: string;
  fetter: number;
  level: number;
  promote_level?: number;
  rarity: number;
  actived_constellation_num: number;
  weapon_type?: string;
  icon?: string;
  side_icon?: string;
  image?: string;
  weapon: { id: number; type: number; rarity: number; level: number; affix_level: number; name?: string; icon?: string };
}

export interface DetailedCharacter {
  base: CharacterListItem;
  weapon: {
    id: number;
    type: number;
    rarity: number;
    level: number;
    affix_level: number;
    name?: string;
    icon?: string;
    desc?: string;
    promote_level?: number;
    main_property?: PanelProperty;
    sub_property?: PanelProperty | null;
  };
  relics: Reliquary[];
  constellations: { id: number; name: string; icon: string; effect: string; is_actived: boolean; pos: number }[];
  costumes?: { id: number; icon?: string }[];
  selected_properties: PanelProperty[];
  base_properties?: PanelProperty[];
  skills: CharacterSkill[];
  recommend_relic_property?: {
    recommend_properties?: {
      sand_main_property_list?: number[];
      goblet_main_property_list?: number[];
      circlet_main_property_list?: number[];
      sub_property_list?: number[];
    };
  };
}

/** 技能：skill_type=1 战斗天赋（普攻/E/Q），=2 固有天赋；图标为完整 URL */
export interface CharacterSkill {
  skill_id: number;
  skill_type: number;
  level: number;
  name: string;
  icon: string;
  desc: string;
  skill_affix_list?: { name: string; value: string }[];
}

export interface Reliquary {
  id: number;
  name: string;
  icon: string;
  pos: number;
  rarity: number;
  level: number;
  set: { name: string; effects?: { activation_number: number; effect: string }[] };
  pos_name: string;
  main_property: ReliquaryProperty;
  sub_property_list: ReliquaryProperty[];
}

export interface ReliquaryProperty {
  property_type: number;
  /** 带单位的字符串（如 "5.8%" / "311"） */
  value: string;
  /** 强化命中次数（显示为 times + 1） */
  times: number;
}

/** 后端 ApiError 的序列化结构 */
export interface ApiErrorShape {
  code: number;
  message: string;
}

export function isApiError(e: unknown): e is ApiErrorShape {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

export function errText(e: unknown): string {
  if (isApiError(e)) {
    return `[${e.code}] ${e.message}`;
  }
  return String(e);
}

export const api = {
  ensureStorage: () => invoke<void>("ensure_storage"),
  homeFeed: (isOversea: boolean) => invoke<HomeFeed>("home_feed", { isOversea }),
  homeAnnouncement: (isOversea: boolean, announcementId: string) => invoke<string>("home_announcement", { isOversea, announcementId }),
  listUsers: () => invoke<UserDto[]>("list_users"),

  qrCreate: () => invoke<QrCreateDto>("qr_login_create"),

  qrPoll: (ticket: string) => invoke<QrPollDto>("qr_login_poll", { ticket }),

  captchaSend: (mobile: string, aigis?: string) =>
    invoke<CaptchaSendDto>("mobile_captcha_send", { mobile, aigis: aigis ?? null }),

  captchaLogin: (mobile: string, captcha: string, actionType: string, aigis?: string) =>
    invoke<CaptchaLoginDto>("mobile_captcha_login", { mobile, captcha, actionType, aigis: aigis ?? null }),

  cookieLogin: (raw: string, isOversea: boolean) =>
    invoke<UserDto>("cookie_login", { raw, isOversea }),

  avatarPropertyRefresh: (userId: number, gameUid: string, challenge?: string, cultivation = false) =>
    invoke<AvatarPropertyDto>("avatar_property_refresh", { userId, gameUid, challenge: challenge ?? null, cultivation }),

  avatarPropertyCache: (userId: number, gameUid: string) =>
    invoke<{ data: AvatarPropertyDto; updated_at: number } | null>("avatar_property_cache", { userId, gameUid }),

  cultivationList: (userId: number, gameUid: string) =>
    invoke<Plan[]>("cultivation_list", { userId, gameUid }),

  cultivationChange: (userId: number, gameUid: string, action: Change, target: Target, expected: number) =>
    invoke<Plan[]>("cultivation_change", { userId, gameUid, action, target, expected }),

  removeUser: (id: number) => invoke<void>("remove_user", { id }),

  refreshCookieToken: (id: number) => invoke<UserDto>("refresh_cookie_token", { id }),

  /** 重新拉取角色的游戏内头像（官方 index 接口 role.game_head_icon） */
  refreshRoleAvatar: (userId: number, gameUid: string) =>
    invoke<UserDto>("refresh_role_avatar", { userId, gameUid }),

  exportUserCookies: (id: number) => invoke<string>("export_user_cookies", { id }),

  // ---- 祈愿记录 ----

  gachaArchives: () => invoke<GachaArchiveDto[]>("gacha_archives"),

  gachaStatistics: (archiveId: number) =>
    invoke<GachaStatisticsDto>("gacha_statistics", { archiveId }),

  gachaCountdown: () => invoke<GachaCountdown[]>("gacha_countdown"),

  uigfImport: () => invoke<{ accounts: { uid: string; inserted: number; skipped: number; repaired: number }[] }>("uigf_import"),

  uigfExport: (uid: string) => invoke<string>("uigf_export", { uid }),

  gachaRemoveArchive: (archiveId: number) =>
    invoke<void>("gacha_remove_archive", { archiveId }),

  gachaRefreshByStoken: (userId: number, gameUid: string) =>
    invoke<string>("gacha_refresh_by_stoken", { userId, gameUid }),

  gachaRefreshByWebCache: () => invoke<string>("gacha_refresh_by_web_cache"),

  gachaRefreshByManual: (input: string, aggressive: boolean) =>
    invoke<string>("gacha_refresh_by_manual", { input, aggressive }),

  // ---- 实时便签 ----

  dailyNote: (userId: number, gameUid: string, challenge?: string) =>
    invoke<DailyNoteData>("daily_note", { userId, gameUid, challenge: challenge ?? null }),

  cardCreateVerification: (userId: number) =>
    invoke<{ gt: string; challenge: string }>("card_create_verification", { userId }),

  cardVerifyVerification: (userId: number, challenge: string, validate: string) =>
    invoke<string>("card_verify_verification", { userId, challenge, validate }),

  // ---- 周期挑战记录 ----

  /** 本地历史（kind: abyss | theater | hard），返回该玩法全部期快照 */
  chronicleList: <T>(userId: number, gameUid: string, kind: string) =>
    invoke<T[]>("chronicle_list", { userId, gameUid, kind }),

  /** 拉官方数据合并入库，返回合并后全部期 */
  chronicleRefresh: <T>(userId: number, gameUid: string, kind: string, challenge?: string) =>
    invoke<T[]>("chronicle_refresh", { userId, gameUid, kind, challenge: challenge ?? null }),

  // ---- 反馈中心 ----

  /** 打包诊断信息并打开 GitHub Issue 页面，返回 zip 路径与 Issue 链接 */
  feedbackSubmit: (text: string, imagePaths: string[], includeLogs: boolean, includeDumps: boolean) =>
    invoke<FeedbackResult>("feedback_submit", { text, imagePaths, includeLogs, includeDumps }),

  // ---- 更新体系 ----

  /** 带灰度比例的版本通告（CNB 主源，GitHub 备用） */
  updateNotice: () => invoke<UpdateNotice>("update_notice"),

  /** 指定版本的更新说明 markdown（CNB 主源，GitHub 兜底） */
  updateNotes: (version: string) => invoke<string>("update_notes", { version }),

  /** 安卓：应用内下载 APK，进度经 update://android-progress 推送，返回本地路径 */
  androidUpdateDownload: (url: string, version: string) =>
    invoke<string>("android_update_download", { url, version }),

  // ---- 图像资源 / 数据文件夹 / 首次启动引导 ----

  staticStatus: () => invoke<StaticStatus>("static_res_status"),
  staticEstimate: () => invoke<ImageEstimate[]>("static_res_estimate"),

  /** 后台下载任务快照（标题栏「后台任务」） */
  staticActivity: () =>
    invoke<{ downloading: boolean; items: (GroupProgress & { name: string })[] }>("static_res_activity"),

  staticSetEnabled: (enabled: boolean, groups?: string[]) =>
    invoke<void>("static_res_set_enabled", { enabled, groups: groups ?? null }),

  /** 下载资源组，进度经 static://progress 事件推送 */
  staticDownload: (groups: string[]) => invoke<GroupProgress[]>("static_res_download", { groups }),

  staticCancel: () => invoke<void>("static_res_cancel"),

  staticClear: () => invoke<void>("static_res_clear"),

  guideSetStep: (step: number) => invoke<void>("guide_set_step", { step }),

  dataFolderCheck: (path: string) => invoke<{ has_existing_data: boolean }>("data_folder_check", { path }),

  dataFolderSet: (path: string) => invoke<void>("data_folder_set", { path }),

  dataFolderOpen: () => invoke<void>("data_folder_open"),
};

export interface StaticGroupStatus {
  key: string;
  name: string;
  description: string;
  /** 上次完整下载时间（unix 毫秒），0 为从未完成 */
  fulfilled_at: number;
}

export interface ImageEstimate {
  key: string;
  total: number;
  cached: number;
  total_bytes: number;
  remaining_bytes: number;
}

export interface StaticStatus {
  data_dir: string;
  default_dir: string;
  is_default_dir: boolean;
  /** 用户是否同意把官方图片缓存到本地 */
  enabled: boolean;
  preload: string[];
  paused: boolean;
  /** 首次启动引导进度（4 = 已完成） */
  guide_step: number;
  cache_files: number;
  cache_bytes: number;
  downloading: boolean;
  groups: StaticGroupStatus[];
}

export interface GroupProgress {
  key: string;
  done: number;
  total: number;
  failed: number;
  bytes: number;
  state: "pending" | "running" | "done" | "failed" | "cancelled";
  message: string;
}

export const GUIDE_COMPLETED = 4;

/** feedback_submit 命令的返回（后端 serde rename_all = camelCase） */
export interface FeedbackResult {
  zipPath: string;
  issueUrl: string;
  dumpCount: number;
  imageCount: number;
  clipboardOk: boolean;
}

/** 多源 notice.json（CNB → GitHub，update_notice 命令返回） */
export interface UpdateNotice {
  version: string;
  gray: number;
  /** 安卓 APK 下载地址（无安卓版本时为 null） */
  androidUrl: string | null;
}

// ---------------------------------------------------------------------------
// 祈愿记录类型（对应后端 gacha_stats.rs）
// ---------------------------------------------------------------------------

export interface GachaArchiveDto {
  id: number;
  uid: string;
}

export interface HomeFeed {
  pools: { gacha_type: number; name: string; version: string; end_time: number; names: string[] }[];
  announcements: { id: string; title: string; category: string; date: string; end_time: string; content?: string }[];
  announcement_error: ApiErrorShape | null;
}

export interface OrangeEntry {
  name: string;
  item_type: string;
  pull: number;
  time: string;
  /** 是否当期 UP（true=中，false=歪） */
  is_up: boolean;
}

export interface WishSummary {
  name: string;
  total_count: number;
  from_time: string;
  to_time: string;
  total_orange: number;
  total_purple: number;
  total_blue: number;
  total_unknown: number;
  orange_percent: number;
  purple_percent: number;
  blue_percent: number;
  last_orange_pull: number;
  last_purple_pull: number;
  guarantee_orange_threshold: number;
  guarantee_purple_threshold: number;
  max_orange_pull: number;
  min_orange_pull: number;
  average_orange_pull: number;
  total_up_orange: number;
  total_lost_orange: number;
  average_up_orange_pull: number;
  /** 当前是否处于大保底 */
  guaranteed: boolean;
  /** 该池是否有 UP 概念 */
  has_up: boolean;
  orange_list: OrangeEntry[];
}

export interface StoredItem {
  timezone: number;
  id: number;
  gacha_type: number;
  query_type: number;
  item_id: string;
  name: string;
  item_type: string;
  rank_type: number;
  time: string;
  /** 五星是否命中当期 UP */
  is_up: boolean;
}

export interface HistoryGroup {
  items: StoredItem[];
  count: number;
}

export interface PoolHistory {
  query_type: number;
  name: string;
  groups: HistoryGroup[];
}

export interface EventHistory {
  name: string;
  version: string;
  from: string;
  to: string;
  query_type: number;
  total_count: number;
  items: { name: string; rank_type: number; count: number }[];
  up_orange: { name: string; rank_type: number; count: number }[];
  up_purple: { name: string; rank_type: number; count: number }[];
}

export interface GachaCountdown {
  name: string;
  rank_type: number;
  item_type: "角色" | "武器";
  days: number;
  last_up: string;
  version: string;
}

export interface NameCountEntry {
  name: string;
  item_type: string;
  rank_type: number;
  count: number;
}

export interface GachaStatisticsDto {
  uid: string;
  total_count: number;
  avatar_wish: WishSummary;
  weapon_wish: WishSummary;
  standard_wish: WishSummary;
  chronicled_wish: WishSummary;
  history: PoolHistory[];
  event_history: EventHistory[];
  avatars: NameCountEntry[];
  weapons: NameCountEntry[];
}

// ---------------------------------------------------------------------------
// 实时便签类型（对应后端 daily_note.rs，字段与米哈游 JSON 一致）
// ---------------------------------------------------------------------------

export interface DailyNoteExpedition {
  avatar_side_icon: string;
  status: string;
  remained_time: number;
}

export interface DailyNoteData {
  current_resin: number;
  max_resin: number;
  resin_recovery_time: number;
  finished_task_num: number;
  total_task_num: number;
  is_extra_task_reward_received: boolean;
  remain_resin_discount_num: number;
  resin_discount_num_limit: number;
  current_home_coin: number;
  max_home_coin: number;
  home_coin_recovery_time: number;
  current_expedition_num: number;
  max_expedition_num: number;
  expeditions: DailyNoteExpedition[];
  transformer?: {
    obtained: boolean;
    recovery_time?: { day: number; hour: number; minute: number; second: number; reached: boolean };
  };
  daily_task?: {
    total_num: number;
    finished_num: number;
    is_extra_task_reward_received: boolean;
    attendance_visible: boolean;
    stored_attendance: number;
  };
  archon_quest_progress?: {
    list: { status: string; chapter_num: string; chapter_title: string }[];
    is_finish_all_mainline: boolean;
  };
  fetched_at_ms: number;
}

// ---------------------------------------------------------------------------
// 周期挑战记录类型（对应后端 game_record.rs）
// ---------------------------------------------------------------------------

export interface SpiralAbyss {
  schedule_id: number;
  start_time: number;
  end_time: number;
  total_battle_times: number;
  total_win_times: number;
  max_floor: string;
  reveal_rank: RankAvatar[];
  defeat_rank: RankAvatar[];
  damage_rank: RankAvatar[];
  take_damage_rank: RankAvatar[];
  normal_skill_rank: RankAvatar[];
  energy_skill_rank: RankAvatar[];
  floors: AbyssFloor[];
  total_star: number;
  is_unlock: boolean;
  is_just_skipped_floor: boolean;
  skipped_floor: string | null;
}

export interface RankAvatar {
  avatar_icon: string;
  value: number;
  rarity: number;
}

export interface AbyssFloor {
  index: number;
  icon: string;
  is_unlock: boolean;
  settle_time: number;
  star: number;
  max_star: number;
  levels: AbyssLevel[];
  ley_line_disorder: string[] | null;
}

export interface AbyssLevel {
  index: number;
  star: number;
  max_star: number;
  battles: AbyssBattle[];
  top_half_floor_monster: AbyssMonster[] | null;
  bottom_half_floor_monster: AbyssMonster[] | null;
}

export interface AbyssBattle {
  index: number;
  timestamp: number;
  avatars: { icon: string; level: number; rarity: number }[];
}

export interface AbyssMonster {
  name: string;
  icon: string;
  level: number;
}

export interface RoleCombat {
  data: RoleCombatData[];
  is_unlock: boolean;
}

export interface RoleCombatData {
  detail: {
    rounds_data: TheaterRound[];
    detail_stat: TheaterStat | null;
    backup_avatars: TheaterAvatar[];
    fight_statistics: TheaterFightStats;
  };
  stat: TheaterStat;
  schedule: { start_time: number; end_time: number; schedule_id: number };
  has_data: boolean;
  has_detail_data: boolean;
}

export interface TheaterStat {
  difficulty_id: number;
  max_round_id: number;
  heraldry: number;
  get_medal_round_list: number[];
  medal_num: number;
  coin_num: number;
  avatar_bonus_num: number;
  rent_cnt: number;
  tarot_finished_cnt: number;
}

export interface TheaterRound {
  avatars: TheaterAvatar[];
  choice_cards: TheaterBuff[];
  buffs: TheaterBuff[];
  is_get_medal: boolean;
  round_id: number;
  finish_time: number;
  enemies: { name: string; icon: string; level: number }[];
  splendour_buff: {
    summary: { icon: string; name: string; desc: string } | null;
    buffs: { icon: string; name: string; desc: string; level: number }[];
  } | null;
}

export interface TheaterAvatar {
  name: string;
  /** 1=正常 2=试用 3=支援 */
  avatar_type: number;
  image: string;
  level: number;
  rarity: number;
}

export interface TheaterBuff {
  icon: string;
  name: string;
  desc: string;
  is_enhanced: boolean;
}

export interface TheaterFightStats {
  max_defeat_avatar: StatAvatar | null;
  max_damage_avatar: StatAvatar | null;
  max_take_damage_avatar: StatAvatar | null;
  total_coin_consumed: StatAvatar | null;
  shortest_avatar_list: StatAvatar[];
  total_use_time: number;
  is_show_battle_stats: boolean;
}

export interface StatAvatar {
  avatar_icon: string;
  value: string;
  rarity: number;
}

export interface HardChallenge {
  data: HcScheduleData[];
  is_unlock: boolean;
}

export interface HcScheduleData {
  schedule: { schedule_id: number; start_time: number; end_time: number; is_valid: boolean; name: string };
  single: HcEntry;
  mp: HcEntry;
  blings: { name: string; image: string; is_plus: boolean; rarity: number }[];
}

export interface HcEntry {
  best: { difficulty: number; seconds: number; icon: string } | null;
  challenge: HcChallenge[];
  has_data: boolean;
}

export interface HcChallenge {
  name: string;
  second: number;
  teams: { name: string; image: string; level: number; rank: number; rarity: number }[];
  best_avatar: { side_icon: string; dps: number; kind: number }[];
  monster: { name: string; level: number; icon: string; desc: string[]; tags: { description: string }[] };
}
