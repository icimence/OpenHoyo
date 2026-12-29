import type { Material } from "./cultivation-model";

// scripts/cultivation-icons.mjs 按每行 24 格排布的官方材料图标，不需要联网或另存缓存。
export function MaterialIcon({ item, size }: { item: Material; size: number }) {
  const { tile, rank } = item;
  return (
    <span className={`fd-portrait rarity-${rank} cu-icon`} style={{ width: size, height: size }} aria-hidden>
      <span
        style={{
          width: size,
          height: size,
          backgroundImage: "url('/cultivation.webp')",
          backgroundSize: `${size * 24}px auto`,
          backgroundPosition: `${-(tile % 24) * size}px ${-Math.floor(tile / 24) * size}px`,
        }}
      />
    </span>
  );
}
