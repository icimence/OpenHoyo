/** 游戏入口与状态标记沿用原图，手机与桌面共用同一套映射。 */
const assets = {
  announcement: "/icons/nav/Announcement.png",
  gachalog: "/icons/nav/GachaLog.png",
  dailynote: "/icons/nav/DailyNote.png",
  avatarproperty: "/icons/nav/AvatarProperty.png",
  cultivation: "/icons/nav/Cultivation.png",
  spiralabyss: "/icons/nav/SpiralAbyss.png",
  rolecombat: "/icons/nav/RoleCombat.png",
  hardchallenge: "/icons/nav/HardChallenge.png",
  resin: "/icons/ui/UI_ItemIcon_106.png",
  home_coin: "/icons/ui/UI_ItemIcon_204.png",
  task: "/icons/ui/UI_MarkQuest_Events_Proce.png",
  weekly: "/icons/ui/UI_MarkTower.png",
  archon: "/icons/ui/UI_MarkQuest_Main_Proce.png",
  transformer: "/icons/ui/UI_ItemIcon_220021.png",
  towerStar: "/icons/ui/UI_Icon_Tower_Star.png",
} as const;

export type GameIconName = keyof typeof assets | "expedition";

export function GameIcon({ name, size, className }: { name: GameIconName; size: number; className?: string }) {
  if (name === "expedition") {
    return (
      <svg
        width={size}
        height={size}
        className={className}
        viewBox="0 0 24 24"
        aria-hidden="true"
        stroke="currentColor"
        strokeWidth="1.7"
        fill="none"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="m16 8-3 5-5 3 3-5 5-3Z" />
      </svg>
    );
  }
  return (
    <img
      src={assets[name]}
      className={className}
      width={size}
      height={size}
      style={{ objectFit: "contain", flexShrink: 0 }}
      draggable={false}
      alt=""
    />
  );
}
