import { useState } from "react";
import { ArrowRight, Check, ChevronDown, Minus, Plus, Search, Swords } from "lucide-react";
import { Button, Checkbox, Empty, Input, Notice, Panel, Portrait, Segments, Switch } from "./components";
import { openDialog } from "./ui";
import {
  avatarName,
  calculate,
  canAscend,
  CAPS,
  ELEMENT_NAMES,
  levelCost,
  meetsLevel,
  planKey,
  requiredStage,
  stage,
  TALENTS,
  type Avatar,
  type Catalog,
  type Equipment,
  type Level,
  type Plan,
  type Progress,
  type Target,
} from "./cultivation-model";
import { Materials } from "./cultivation-materials";

function NumberField({
  label,
  value,
  min,
  max,
  set,
  stepper = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  set: (v: number) => void;
  stepper?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  const valid = (n: number) => Number.isInteger(n) && n >= min && n <= max;
  return (
    <div className={stepper ? "cu-stepper" : "cu-number"}>
      {stepper && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={"降低" + label}
          disabled={value <= min}
          onClick={() => set(value - 1)}
        >
          <Minus size={14} />
        </Button>
      )}
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        min={min}
        max={max}
        value={draft ?? value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          if (valid(Number(v))) set(Number(v));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={() => {
          if (draft && !valid(Number(draft))) set(Math.min(max, Math.max(min, Math.round(Number(draft)))));
          setDraft(undefined);
        }}
      />
      {stepper && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={"提高" + label}
          disabled={value >= max}
          onClick={() => set(value + 1)}
        >
          <Plus size={14} />
        </Button>
      )}
    </div>
  );
}

function LevelRow({
  title,
  subtitle,
  from,
  to,
  max,
  setFrom,
  setTo,
  talent = false,
}: {
  title: string;
  subtitle?: string;
  from: Level;
  to: Level;
  max: number;
  setFrom?: (v: Level) => void;
  setTo: (v: Level) => void;
  talent?: boolean;
}) {
  const fromLevel = Math.min(from.level, max);
  return (
    <div className="cu-row-wrap">
      <div className="cu-row">
        <div>
          <b>{title}</b>
          {subtitle && <small>{subtitle}</small>}
        </div>
        {setFrom ? (
          <NumberField
            label={title + "当前等级"}
            min={1}
            max={max}
            value={fromLevel}
            set={(level) => setFrom({ level, ascended: false })}
          />
        ) : (
          <span className="cu-current">
            {from.level || "—"}
            {from.ascended && "+"}
          </span>
        )}
        <ArrowRight size={14} />
        <NumberField
          label={title + "目标等级"}
          value={to.level}
          min={Math.max(1, fromLevel)}
          max={max}
          stepper
          set={(level) => setTo({ level, ascended: level === from.level && from.ascended })}
        />
      </div>
      {!talent && (
        <div className="cu-break">
          {setFrom && canAscend(from.level, max) && (
            <Checkbox
              label={"当前已突破"}
              aria-label={title + "当前已突破"}
              checked={from.ascended}
              onCheckedChange={(ascended) => setFrom({ ...from, ascended })}
            />
          )}
          {canAscend(to.level, max) && !(from.level === to.level && from.ascended) && (
            <Checkbox
              label={"含 " + to.level + " 级突破"}
              aria-label={title + "目标含突破"}
              checked={to.ascended}
              onCheckedChange={(ascended) => setTo({ ...to, ascended })}
            />
          )}
        </div>
      )}
    </div>
  );
}

type Choice = { key: string; item: Equipment; name: string; sub: string };
function SearchList({ items, choose }: { items: Choice[]; choose: (key: string) => void }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(36);
  const matches = items.filter((x) => (x.name + x.sub).includes(query.trim()));
  return (
    <div className="fd-stack">
      <Input
        aria-label="搜索名称"
        placeholder="搜索名称"
        leftIcon={<Search size={16} />}
        value={query}
        onChange={(v) => {
          setQuery(v);
          setLimit(36);
        }}
      />
      <div className="cu-options">
        {matches.slice(0, limit).map(({ item, name, key, sub }) => (
          <Button key={key} variant="ghost" onClick={() => choose(key)}>
            <Portrait name={item.name} item url={item.icon} rank={item.rank} size={38} />
            <span>
              {name}
              <small>{sub}</small>
            </span>
          </Button>
        ))}
      </div>
      {matches.length > limit && (
        <Button variant="secondary" onClick={() => setLimit(limit + 36)}>
          显示更多
        </Button>
      )}
      {!matches.length && (
        <p className="fd-caption">
          {query.includes("奇偶")
            ? "米游社没有提供奇偶的可升级战斗天赋。"
            : query.includes("星锋剑")
              ? "米游社没有提供星锋剑的强化消耗。"
              : "没有匹配的结果"}
        </p>
      )}
    </div>
  );
}
function chooseItem(label: string, items: Choice[], onSelect: (key: string) => void) {
  const dialog = openDialog(
    label,
    <SearchList
      items={items}
      choose={(key) => {
        dialog.close();
        onSelect(key);
        console.info("[cultivation] " + label, key);
      }}
    />,
    null,
    { wide: true },
  );
}

function ItemButton({
  item,
  name,
  sub,
  label,
  onClick,
}: {
  item: Equipment;
  name: string;
  sub: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button variant="ghost" className="cu-choose" onClick={onClick}>
      <Portrait name={item.name} item url={item.icon} rank={item.rank} size={52} />
      <span>
        <b>
          <span className="sr-only">{label}，</span>
          {name}
        </b>
        <small>{sub}</small>
      </span>
      <ChevronDown size={17} />
    </Button>
  );
}
const initial = { level: 1, ascended: false };
const weaponChoices = (db: Catalog, type?: number) =>
  Object.values(db.weapons)
    .filter((w) => !type || w.type === type)
    .sort((a, b) => b.rank - a.rank || b.id - a.id)
    .map((w) => ({ key: String(w.id), name: w.name, sub: w.rank + " 星 · 最高 " + w.max + " 级", item: w }));
function WeaponCalculator({ db, day }: { db: Catalog; day: number }) {
  const choices = weaponChoices(db);
  const [w, setWeapon] = useState(choices[0].item);
  const [from, setFrom] = useState(initial);
  const [to, setTo] = useState({ level: w.max, ascended: false });
  const cost = levelCost(w, db.curves[w.rank], from, to);
  return (
    <div className="cu-split">
      <Panel className="cu-form">
        <ItemButton
          item={w}
          name={w.name}
          sub={w.rank + " 星 · 最高 " + w.max + " 级"}
          label="选择武器"
          onClick={() =>
            chooseItem("选择武器", choices, (key) => {
              const next = db.weapons[Number(key)];
              setWeapon(next);
              setFrom(initial);
              setTo({ level: next.max, ascended: false });
            })
          }
        />
        <Labels />
        <LevelRow
          title="武器"
          from={from}
          to={to}
          max={w.max}
          setTo={setTo}
          setFrom={(v) => {
            setFrom(v);
            if (!meetsLevel(to, v)) setTo(v);
          }}
        />
        <p className="fd-caption">
          单独计算武器强化与突破消耗。如需跟踪装备进度，请在「我的角色」中一并设置武器目标。
        </p>
      </Panel>
      <Materials db={db} costs={[{ character: {}, talents: [], weapon: cost }]} day={day} />
    </div>
  );
}

function Labels() {
  return (
    <div className="cu-row cu-labels">
      <span>养成项目</span>
      <span>当前</span>
      <span />
      <span>目标等级</span>
    </div>
  );
}

interface Props {
  db: Catalog;
  day: number;
  roster: Progress[];
  plans: Plan[];
  selected?: string;
  busy: boolean;
  save: (target: Target, revision: number, done: boolean) => void;
}

export function Editor(props: Props) {
  const { db, roster, selected, plans } = props;
  const [mode, setMode] = useState(roster.length ? "mine" : "all");
  const [choice, setChoice] = useState(selected);
  const mine = mode === "mine";
  const entries = mine
    ? roster.map((r) => [planKey(r), db.avatars[planKey(r)]] as const)
    : Object.entries(db.avatars);
  const key = entries.find(([k]) => k === choice)?.[0] ?? entries[0]?.[0];
  const current = mine ? roster.find((p) => planKey(p) === key) : undefined;
  const plan = mine ? plans.find((p) => planKey(p.target) === key) : undefined;
  function chooseAvatar() {
    const options = entries.map(([key, a], i) => ({
      key,
      name: avatarName(a),
      item: a,
      sub: ELEMENT_NAMES[a.element] + "元素 · " + (mine ? `Lv.${roster[i].level}` : a.rank + " 星"),
    }));
    chooseItem("选择角色", options, setChoice);
  }
  return (
    <>
      <Segments
        label="计算对象"
        value={mode}
        onChange={(v) => {
          setChoice(undefined);
          setMode(v);
        }}
        items={[
          ...(roster.length ? [{ value: "mine", label: "我的角色" }] : []),
          { value: "all", label: "全部角色" },
          { value: "weapon", label: "武器", icon: Swords },
        ]}
      />
      {mode === "weapon" ? (
        <WeaponCalculator db={db} day={props.day} />
      ) : !key ? (
        <Empty title="没有可计算的角色" hint="重新同步角色，或选择全部角色手动计算。" />
      ) : (
        <AvatarCalculator
          {...props}
          key={mode + key + (plan?.revision ?? 0)}
          a={db.avatars[key]}
          current={current}
          plan={plan}
          choose={chooseAvatar}
        />
      )}
    </>
  );
}

function AvatarCalculator({
  db,
  day,
  busy,
  save,
  a,
  current,
  plan,
  choose,
}: Props & {
  a: Avatar;
  current?: Progress;
  plan?: Plan;
  choose: () => void;
}) {
  const [manual, setManual] = useState<Progress>({
    ...initial,
    avatar_id: a.id,
    element: a.element,
    talents: [1, 1, 1],
    weapon: null,
  });
  const from = current ?? manual;
  const editing = !!plan && !plan.completed_at;
  const [target, setTarget] = useState<Target>(() => {
    if (editing) {
      const goal = plan.target;
      // 同步后某一项目可能超出原目标。编辑时不允许反向调低当前等级。
      const level = Math.min(a.max, Math.max(from.level, goal.level));
      const weapon = !plan.weapon_done && goal.weapon;
      return {
        ...goal,
        level,
        ascended: (level === from.level && from.ascended) || (level === goal.level && goal.ascended),
        talents: goal.talents.map((n, i) => Math.max(n, from.talents[i])),
        weapon: weapon || null,
      };
    }
    return {
      avatar_id: a.id,
      element: a.element,
      level: a.max,
      ascended: false,
      talents: current ? current.talents.map((v) => v || 1) : [10, 10, 10],
      weapon: null,
    };
  });
  const patch = (v: Partial<Target>) => setTarget((old) => ({ ...old, ...v }));
  const result = calculate(db, from, target);
  const need = requiredStage(target.talents);
  const missingLevel = need > stage(target);
  const w = from.weapon && db.weapons[from.weapon.id];
  const selected = target.weapon && db.weapons[target.weapon.id];
  const showWeapon = !!target.weapon && !!w && target.weapon.id === w.id;
  const weaponOptions = () => weaponChoices(db, a.type);
  function pickWeapon(id: string) {
    const weapon = db.weapons[Number(id)];
    setManual({ ...manual, weapon: { ...initial, id: weapon.id } });
    patch({ weapon: { id: weapon.id, level: weapon.max, ascended: false } });
  }
  function setWeapon(enabled: boolean) {
    if (!enabled) patch({ weapon: null });
    else if (current && w) patch({ weapon: { id: w.id, level: w.max, ascended: false } });
    else chooseItem("选择武器", weaponOptions(), pickWeapon);
  }
  function setBase(value: Partial<Progress>) {
    const next = { ...manual, ...value };
    setManual(next);
    patch({
      ...(!meetsLevel(target, next) && { level: next.level, ascended: next.ascended }),
      talents: target.talents.map((n, i) => Math.max(n, next.talents[i])),
      ...(next.weapon && target.weapon && !meetsLevel(target.weapon, next.weapon) && { weapon: next.weapon }),
    });
  }
  return (
    <div className="cu-split">
      <Panel className="cu-form">
        <ItemButton
          item={a}
          name={avatarName(a)}
          sub={ELEMENT_NAMES[a.element] + "元素 · " + a.rank + " 星"}
          label="选择角色"
          onClick={choose}
        />
        <Labels />
        <LevelRow
          title="角色"
          max={a.max}
          from={from}
          to={target}
          setFrom={current ? undefined : (v) => setBase(v)}
          setTo={(v) => patch({ level: v.level, ascended: v.ascended })}
        />
        {current?.uncertain && (
          <Checkbox
            label={`已完成 ${from.level} 级突破`}
            description="米游社未返回突破阶段，请按游戏内进度确认。"
            checked={target.confirmed_level === from.level}
            onCheckedChange={(v) => patch({ confirmed_level: v ? from.level : null })}
          />
        )}
        <div className="fd-row cu-presets">
          <b>战斗天赋</b>
          <div className="fd-actions">
            {[0, 6, 8, 10].map((v) => (
              <Button
                key={v}
                size="sm"
                variant="ghost"
                onClick={() => patch({ talents: from.talents.map((n) => Math.max(1, n, v)) })}
              >
                {v ? "全 " + v : "保持"}
              </Button>
            ))}
          </div>
        </div>
        {a.skills.map((skill, i) => (
          <LevelRow
            key={skill.id}
            title={TALENTS[i]}
            subtitle={skill.name}
            max={10}
            talent
            from={{ level: from.talents[i], ascended: false }}
            to={{ level: target.talents[i], ascended: false }}
            setFrom={
              current
                ? undefined
                : (v) => setBase({ talents: from.talents.map((n, j) => (i === j ? v.level : n)) })
            }
            setTo={(v) => patch({ talents: target.talents.map((n, j) => (i === j ? v.level : n)) })}
          />
        ))}
        {missingLevel && (
          <Notice>
            天赋目标需要先完成 {CAPS[need - 1]} 级突破。
            <Button
              size="sm"
              variant="secondary"
              onClick={() => patch({ level: CAPS[need - 1], ascended: true })}
            >
              补齐突破
            </Button>
          </Notice>
        )}
        <div className="fd-row cu-weapon-toggle">
          <div>
            <b>同时养成武器</b>
            {current && <small>{w?.name ?? (from.weapon ? "暂无官方强化数据" : "未同步到装备")}</small>}
          </div>
          <Switch
            ariaLabel="同时养成武器"
            disabled={!!current && !w && !target.weapon}
            checked={!!target.weapon}
            onCheckedChange={setWeapon}
          />
        </div>
        {showWeapon && selected && from.weapon && target.weapon && (
          <>
            {!current && (
              <ItemButton
                item={selected}
                name={selected.name}
                sub={selected.rank + " 星"}
                label="选择武器"
                onClick={() => chooseItem("选择武器", weaponOptions(), pickWeapon)}
              />
            )}
            <LevelRow
              title="武器"
              max={selected.max}
              from={from.weapon}
              to={target.weapon}
              setFrom={current ? undefined : (v) => setBase({ weapon: { ...v, id: selected.id } })}
              setTo={(v) => patch({ weapon: { ...v, id: selected.id } })}
            />
          </>
        )}
        {result.issue && <Notice>{result.issue}</Notice>}
        {current ? (
          <>
            <Button
              disabled={busy || !!result.issue || (result.done && !editing) || missingLevel}
              onClick={() => save(target, plan?.revision ?? 0, result.done)}
            >
              <Check size={16} />
              {result.done
                ? editing
                  ? "保存并完成计划"
                  : "已达到当前目标"
                : editing
                  ? "更新养成目标"
                  : "加入养成计划"}
            </Button>
            <p className="fd-caption">按基础天赋等级计算。同步后自动更新进度，达成目标即停止首页提醒。</p>
          </>
        ) : (
          <p className="fd-caption">手动计算只用于预览。选择已同步的角色后，可以保存计划并在首页查看提醒。</p>
        )}
      </Panel>
      <Materials db={db} costs={[result]} day={day} />
    </div>
  );
}
