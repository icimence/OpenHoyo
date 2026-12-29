import { useEffect, useLayoutEffect, useState } from "react";
import { Calculator, CheckCircle2, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { openAccounts } from "./account";
import {
  Busy,
  Button,
  Empty,
  Heading,
  IconButton,
  Notice,
  Panel,
  Portrait,
  Refresh,
  Segments,
  useNow,
} from "./components";
import { useAccount } from "./session";
import { confirmDialog, toast } from "./ui";
import { useCultivation } from "./cultivation-data";
import { Editor } from "./cultivation-editor";
import { Materials } from "./cultivation-materials";
import {
  avatarName,
  gameDay,
  planKey,
  TALENTS,
  type Catalog,
  type EvaluatedPlan,
  type Level,
  type Target,
} from "./cultivation-model";
import "./cultivation.css";

const level = (value: Level) => value.level + (value.ascended ? "+" : "");
type View = "active" | "done" | "edit";

export default function Cultivation({ avatarId }: { avatarId?: number }) {
  const { user, role } = useAccount();
  const { db, rows, roster, updated, loading, busy, error, refresh, change } = useCultivation(
    user?.id,
    role?.game_uid,
  );
  const [view, setView] = useState<View>();
  const [selection, setSelection] = useState<string>();
  const [focus, setFocus] = useState<string>();
  const [warning, setWarning] = useState("");
  const now = useNow();
  const day = gameDay(now, role?.region);
  const active = rows.filter((p) => !p.done);
  const done = rows.filter((p) => p.done);
  const page = view ?? (avatarId || !rows.length ? "edit" : active.length ? "active" : "done");
  const visible = page === "done" ? done : active;
  const focused = active.find((p) => p.key === focus);

  useLayoutEffect(() => {
    document.querySelector<HTMLElement>('main[data-page="cultivation"]')?.scrollTo({ top: 0 });
  }, [page, selection]);

  useEffect(() => {
    if (!avatarId || loading) return;
    const current = roster.find((r) => r.avatar_id === Number(avatarId));
    setWarning(current ? "" : "当前角色没有可用的官方养成数据，请重新同步或选择其他角色。");
    setSelection(current && planKey(current));
    setView("edit");
  }, [avatarId, loading]);

  function edit(key?: string) {
    setSelection(key);
    setWarning("");
    setView("edit");
    console.info("[cultivation] 打开计算器", key ?? "新计划");
  }
  async function save(target: Target, revision: number, completed: boolean) {
    if (await change("save", target, revision)) {
      setFocus(undefined);
      setView(completed ? "done" : "active");
      toast(completed ? "养成计划已完成" : "已保存养成计划", "success");
    }
  }
  async function remove(row: EvaluatedPlan) {
    const name = row.avatar ? avatarName(row.avatar) : "该角色";
    if (!(await confirmDialog("移除养成计划", `确定移除${name}的养成目标？已同步的角色信息会保留。`, "移除")))
      return;
    if (await change("remove", row.plan.target, row.plan.revision)) {
      setFocus(undefined);
      toast("已移除养成计划", "success");
    }
  }
  async function sync() {
    if ((await refresh()) === false) throw new Error("角色同步失败");
  }
  return (
    <>
      <Heading
        title="养成计划"
        subtitle={
          role
            ? "UID " +
              role.game_uid +
              (updated ? " · 同步于 " + new Date(updated).toLocaleString("zh-CN", { hour12: false }) : "")
            : "可直接计算材料，登录并同步角色后可保存目标。"
        }
      >
        {role ? (
          <Refresh label="同步角色" disabled={busy} onRefresh={sync} />
        ) : (
          <Button onClick={openAccounts}>{user ? "切换账号" : "登录米游社"}</Button>
        )}
        {role && page !== "edit" && (
          <Button onClick={() => edit(roster.map(planKey).find((key) => !rows.some((p) => p.key === key)))}>
            <Plus size={16} />
            新建计划
          </Button>
        )}
      </Heading>
      {error && (
        <Notice error>
          {updated && "当前显示上次同步结果 · "}
          {error}
          <Button variant="secondary" size="sm" onClick={() => void refresh()}>
            重试
          </Button>
        </Notice>
      )}
      {warning && <Notice dismiss={() => setWarning("")}>{warning}</Notice>}
      {loading ? (
        <Busy label="正在读取养成计划" />
      ) : (
        db && (
          <>
            {role && (
              <Segments<View>
                label="养成视图"
                value={page}
                variant="underline"
                className="cu-nav"
                items={[
                  { value: "active", label: `进行中 ${active.length}`, icon: ListChecks },
                  { value: "done", label: `已完成 ${done.length}`, icon: CheckCircle2 },
                  { value: "edit", label: "养成计算器", icon: Calculator },
                ]}
                onChange={(v) => {
                  setWarning("");
                  setFocus(undefined);
                  if (v === "edit") edit();
                  else setView(v);
                }}
              />
            )}
            {page === "edit" ? (
              <>
                {role && !roster.length && (
                  <Notice>还没有可用的练度数据，请同步角色。也可以先手动计算。</Notice>
                )}
                <Editor
                  key={selection ?? "new"}
                  db={db}
                  day={day}
                  roster={roster}
                  selected={selection}
                  plans={rows.map((r) => r.plan)}
                  busy={busy}
                  save={save}
                />
              </>
            ) : visible.length ? (
              <div className={page === "active" ? "cu-split" : "cu-completed"}>
                <div className="fd-stack">
                  {visible.map((row) => (
                    <PlanCard
                      key={row.key}
                      row={row}
                      db={db}
                      busy={busy}
                      edit={() => edit(row.key)}
                      remove={() => void remove(row)}
                      focused={focused?.key === row.key}
                      select={
                        active.length > 1 && !row.done
                          ? () => setFocus(focused?.key === row.key ? undefined : row.key)
                          : undefined
                      }
                    />
                  ))}
                </div>
                {page === "active" && (
                  <Materials
                    key={focused?.key ?? "all"}
                    day={day}
                    db={db}
                    summary={!focused}
                    costs={focused ? [focused.result] : active.map((p) => p.result)}
                  />
                )}
              </div>
            ) : (
              <Panel>
                <Empty
                  icon="cultivation"
                  title={page === "done" ? "还没有已完成的计划" : "还没有进行中的计划"}
                  hint={
                    page === "done"
                      ? "同步后，达到全部目标的角色会自动移到这里。"
                      : "为已同步的角色设置目标，首页会提醒你今天可以刷哪些材料。"
                  }
                >
                  {page === "active" && <Button onClick={() => edit()}>制定养成目标</Button>}
                </Empty>
              </Panel>
            )}
          </>
        )
      )}
    </>
  );
}

function PlanCard({
  db,
  row,
  busy,
  edit,
  remove,
  select,
  focused,
}: {
  db: Catalog;
  row: EvaluatedPlan;
  busy: boolean;
  edit: () => void;
  remove: () => void;
  select?: () => void;
  focused: boolean;
}) {
  const { plan, avatar, current, done, result } = row;
  const { target } = plan;
  const name = avatar ? avatarName(avatar) : "未收录的角色";
  const weapon = target.weapon && db.weapons[target.weapon.id];
  return (
    <Panel className="cu-plan" selected={focused} aria-label={name + "养成计划"}>
      <div className="fd-row">
        <Portrait name={avatar?.name ?? name} item url={avatar?.icon} rank={avatar?.rank} size={52} />
        <div className="cu-title">
          <h2>{name}</h2>
          <small className={done ? "text-success" : "text-primary"}>
            {done ? "已完成" : "养成中"} · Lv.{!done && current && level(current) + " → "}
            {level(target)}
          </small>
        </div>
        {current && (
          <IconButton icon={Pencil} label={"修改" + name + "的目标"} disabled={busy} onClick={edit} />
        )}
        <IconButton icon={Trash2} label={"移除" + name + "的计划"} disabled={busy} onClick={remove} />
      </div>
      <div className="cu-plan-talents">
        {target.talents.map((goal, i) => {
          const v = current?.talents[i];
          return (
            <div key={i}>
              <small>{TALENTS[i]}</small>
              <b>
                {!done && v && v < goal ? `${v} → ${goal}` : goal}
                {done || (v && v >= goal) ? <CheckCircle2 size={14} /> : null}
              </b>
            </div>
          );
        })}
      </div>
      {weapon && target.weapon && (
        <div className="cu-plan-weapon">
          <Portrait name={weapon.name} item url={weapon.icon} rank={weapon.rank} size={30} />
          {weapon.name}
          <b>
            Lv.
            {!done &&
              !result.weaponDone &&
              current?.weapon?.id === weapon.id &&
              level(current.weapon) + " → "}
            {level(target.weapon)}
          </b>
          {(done || result.weaponDone) && <CheckCircle2 size={15} />}
        </div>
      )}
      {!done && result.issue && <Notice>{result.issue}</Notice>}
      {!done && current?.uncertain && target.confirmed_level !== current.level && (
        <p className="fd-caption">尚未确认当前突破阶段，可在修改目标时确认。</p>
      )}
      {select && (
        <Button size="sm" variant="secondary" aria-pressed={focused} onClick={select}>
          {focused ? "查看全部材料" : "只看此角色材料"}
        </Button>
      )}
    </Panel>
  );
}
