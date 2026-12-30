import { GameIcon, type GameIconName } from "./game-icon";
import { type ReactNode, useEffect, useState, useRef } from "react";
import { type LucideIcon, ChevronRight, CircleAlert, Inbox, LogIn, X } from "lucide-react";
import { motion } from "motion/react";
import { Button, type ButtonProps } from "@/components/motion/button/base";
import { Card, type CardProps } from "@/components/motion/card";
import { Alert, AlertContent, AlertIcon } from "@/components/motion/alert";
import { Loader } from "@/components/motion/loader";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/components/motion/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { Tooltip } from "@/components/motion/tooltip";
import { RefreshButton } from "@/components/motion/refresh-button";
import { DigitSwap } from "@/components/motion/digit-swap";
import { EASE_OUT } from "@/lib/ease";
import { cn } from "@/lib/utils";
import { progressPercent } from "./home-model";
import { bundledIconSrc, iconSrc } from "./gacha-view-utils";
import { img } from "./img";
import { useReducedMotion } from "./theme";
export { Button, Card, Loader, DigitSwap, Tooltip };
export { Input } from "@/components/motion/input";
export { Switch } from "@/components/motion/switch";
export { Checkbox } from "@/components/motion/checkbox";

export function IconButton({ label, icon: Icon, ...props }: ButtonProps & { label: string; icon: LucideIcon }) {
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon" aria-label={label} {...props}>
        <Icon size={17} />
      </Button>
    </Tooltip>
  );
}

export function Refresh({
  onRefresh,
  disabled,
  label = "刷新",
}: {
  onRefresh: () => unknown;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <RefreshButton
      className="fd-refresh"
      disabled={disabled}
      onRefresh={onRefresh}
      labels={{ refresh: label, refreshing: "同步中", updated: "已更新" }}
    />
  );
}

export function LinkButton({ children, className, ...rest }: ButtonProps) {
  return (
    <Button variant="ghost" size="sm" className={cn("fd-link", className)} {...rest}>
      {children}
      <ChevronRight size={14} />
    </Button>
  );
}

export function Panel({ className, ...props }: CardProps) {
  return <Card size="compact" className={cn("fd-card", className)} {...props} />;
}

export function Heading({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="fd-heading">
      <div>
        <h1>{title}</h1>
        {subtitle && <div className="fd-caption">{subtitle}</div>}
      </div>
      {children && <div className="fd-actions">{children}</div>}
    </header>
  );
}

export function SectionTitle({
  icon: Icon,
  title,
  children,
}: {
  icon?: LucideIcon | GameIconName;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="fd-section-title">
      <h2>
        {typeof Icon === "string" ? <GameIcon name={Icon} size={22} /> : Icon && <Icon size={18} />}
        {title}
      </h2>
      {children}
    </div>
  );
}

export function Busy({ label = "正在加载" }: { label?: string }) {
  return (
    <div className="fd-busy" role="status">
      <Loader size={24} variant="comet" label={label} />
      <span>{label}</span>
    </div>
  );
}

export function Empty({
  title,
  hint,
  icon: Icon = Inbox,
  children,
}: {
  title: string;
  hint?: ReactNode;
  icon?: LucideIcon | GameIconName;
  children?: ReactNode;
}) {
  return (
    <div className="fd-empty">
      <span className="fd-empty-icon">
        {typeof Icon === "string" ? <GameIcon name={Icon} size={32} /> : <Icon size={25} />}
      </span>
      <strong>{title}</strong>
      {hint && <p>{hint}</p>}
      {children}
    </div>
  );
}

export function LoginRequired({
  login,
  missingRole,
  feature,
  icon,
}: {
  icon?: GameIconName;
  login: () => void;
  missingRole: boolean;
  feature: string;
}) {
  return (
    <Panel className="fd-login-required">
      <Empty
        icon={icon ?? LogIn}
        title={missingRole ? "当前账号未绑定原神角色" : `登录后查看${feature}`}
        hint={missingRole ? "可切换至已绑定角色的米游社账号。" : "使用米游社账号同步角色数据。"}
      >
        <Button onClick={login}>{missingRole ? "切换账号" : "登录米游社"}</Button>
      </Empty>
    </Panel>
  );
}

export function Notice({
  children,
  error,
  dismiss,
}: {
  children: ReactNode;
  error?: boolean;
  dismiss?: () => void;
}) {
  return (
    <Alert variant={error ? "destructive" : "info"} className="fd-notice">
      <AlertIcon>
        <CircleAlert size={16} />
      </AlertIcon>
      <AlertContent>{children}</AlertContent>
      {dismiss && <IconButton label="关闭提示" icon={X} onClick={dismiss} />}
    </Alert>
  );
}

export type Option<T extends string = string> = {
  value: T;
  label: string;
  disabled?: boolean;
  icon?: LucideIcon;
  leading?: ReactNode;
};

interface ChoiceProps<T extends string> {
  label: string;
  value: T;
  items: readonly Option<T>[];
  onChange: (value: T) => void;
  className?: string;
  disabled?: boolean;
}

export function Picker<T extends string>({
  label,
  value,
  onChange,
  items,
  className,
  disabled,
  closeOnPageScroll,
}: ChoiceProps<T> & { closeOnPageScroll?: boolean }) {
  const selected = items.find((i) => i.value === value);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!closeOnPageScroll || !open) return;
    // 下拉列表挂在 body，只监听页面滚动，避免在列表内滚动时收起。
    const page = root.current?.closest(".fd-scroll");
    const close = () => setOpen(false);
    page?.addEventListener("scroll", close);
    return () => page?.removeEventListener("scroll", close);
  }, [closeOnPageScroll, open]);
  return (
    <div ref={root} className={cn("fd-picker", className)}>
      <Select
        value={value}
        onValueChange={(v) => onChange(v as T)}
        disabled={disabled || !items.length}
        open={closeOnPageScroll ? open : undefined}
        onOpenChange={closeOnPageScroll ? setOpen : undefined}
      >
        <SelectTrigger className="fd-picker-btn">
          <span className="sr-only">{label}</span>
          {selected?.leading}
          <SelectValue placeholder={selected?.label ?? label} />
        </SelectTrigger>
        <SelectContent className="min-w-40">
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value} disabled={i.disabled} leading={i.leading}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function Segments<T extends string>({
  label,
  value,
  onChange,
  items,
  className,
  variant = "segment",
  disabled,
}: ChoiceProps<T> & {
  variant?: "underline" | "segment" | "pill";
}) {
  return (
    <Tabs<T> variant={variant} value={value} onValueChange={onChange} className={cn("fd-tabs", className)}>
      <TabsList aria-label={label}>
        {items.map(({ value: key, label: text, disabled: off, icon: Icon }) => (
          <TabsTrigger key={key} value={key} disabled={disabled || off} icon={Icon && <Icon size={15} />}>
            {text}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

// beUI 未提供连续进度条，沿用其 EASE_OUT 和减少动态效果的约定。
export function Meter({
  label,
  value,
  max,
  color,
  className,
}: {
  label: string;
  value: number | null;
  max: number;
  color?: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const pct = progressPercent(value ?? 0, max);
  return (
    <div
      className={cn("fd-meter", className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(1, max)}
      aria-valuenow={value === null ? undefined : Math.max(0, Math.min(max, value))}
      aria-valuetext={value === null ? "暂无可靠记录" : undefined}
    >
      <motion.div
        initial={reduce ? false : { scaleX: 0 }}
        animate={{ scaleX: pct / 100 }}
        transition={{ ease: EASE_OUT, duration: reduce ? 0 : 0.45 }}
        style={{ backgroundColor: color }}
      />
    </div>
  );
}

// React 管理图片回退。图鉴 → 内置图标 → 首字，官方 URL 仍由 img() 和全局回退处理。
export function Portrait({
  name,
  url,
  fallbackUrl,
  className,
  size = 42,
  rank,
  item = false,
}: {
  name: string;
  url?: string | null;
  fallbackUrl?: string | null;
  className?: string;
  size?: number | "100%";
  rank?: number;
  item?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
  const sources = [img(url), img(fallbackUrl), ...(item && name ? [iconSrc(name), bundledIconSrc(name)] : [])];
  const src = sources.find((s) => s && !failed.includes(s));
  return (
    <span
      aria-hidden
      className={cn("fd-portrait", rank && `rarity-${rank}`, className)}
      style={{ width: size, height: size }}
    >
      {src ? (
        <img key={src} src={src} alt="" loading="lazy" onError={() => setFailed((prev) => [...prev, src])} />
      ) : (
        <span aria-hidden>{Array.from(name)[0] || "·"}</span>
      )}
    </span>
  );
}

export function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

export function useNow(interval = 60_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, interval);
    window.addEventListener("hoyo-resume", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("hoyo-resume", refresh);
    };
  }, [interval]);
  return now;
}
