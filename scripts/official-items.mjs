// 游戏真实物品 ID 来自官方养成计算器。公告负责 UP 决策，目录只补齐身份与星级。
export const CALCULATOR = "https://api-takumi.mihoyo.com/event/e20200928calculate/";
const PAGE_SIZE = 200;

export async function fetchList(kind, request = fetch) {
  const items = [];
  let total;
  for (let page = 1; page <= 100; page++) {
    const response = await request(`${CALCULATOR}v1/${kind}/list`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Referer: "https://act.mihoyo.com/" },
      body: JSON.stringify({ element_attr_ids: [], weapon_cat_ids: [], page, size: PAGE_SIZE, is_all: true, lang: "zh-cn" }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`官方物品目录 ${kind} page=${page} HTTP ${response.status}`);
    const json = await response.json();
    if (json.retcode !== 0) throw new Error(`官方物品目录 ${kind} retcode=${json.retcode} message=${json.message}`);
    const data = json.data;
    if (!Array.isArray(data?.list) || !Number.isSafeInteger(data.total) || data.total <= 0) throw new Error(`官方物品目录 ${kind} 结构异常`);
    total ??= data.total;
    if (total !== data.total) throw new Error(`官方物品目录 ${kind} 在分页期间变化，请重试`);
    if (!data.list.length) throw new Error(`官方物品目录 ${kind} 分页提前结束：${items.length}/${total}`);
    items.push(...data.list);
    if (items.length === total) return items;
    if (items.length > total) throw new Error(`官方物品目录 ${kind} 分页条目超出 total`);
  }
  throw new Error(`官方物品目录 ${kind} 超出分页上限`);
}

export async function fetchOfficialLists(request = fetch) {
  return Promise.all([fetchList("avatar", request), fetchList("weapon", request)]);
}

export async function fetchOfficialItems(request = fetch) {
  const [avatars, weapons] = await fetchOfficialLists(request);
  const result = new Map();
  for (const [items, type, rankKey] of [[avatars, "角色", "avatar_level"], [weapons, "武器", "weapon_level"]]) {
    for (const item of items) {
      const id = Number(item.id), rank = Number(item[rankKey]);
      if (!Number.isSafeInteger(id) || (type === "角色" ? id < 10000000 || id >= 20000000 : id < 10000 || id >= 100000)
        || typeof item.name !== "string" || !item.name.trim() || ![1, 2, 3, 4, 5].includes(rank)) {
        throw new Error(`官方物品目录 ${type} 含无效游戏 ID/名称/星级：${item.id}`);
      }
      const value = [item.name.trim(), type, rank];
      if (result.has(id) && JSON.stringify(result.get(id)) !== JSON.stringify(value)) throw new Error(`官方物品目录 ID ${id} 对应多组名称/类型/星级`);
      result.set(id, value); // 旅行者不同元素形态共用 ID，内容相同时去重。
    }
  }
  return Object.fromEntries(result);
}

export function mergeCatalog(names, metadata, official) {
  const mergedNames = { ...names }, mergedMetadata = { ...metadata };
  for (const [id, value] of Object.entries(official)) {
    mergedNames[id] = value[0];
    mergedMetadata[id] = value;
  }
  return { names: mergedNames, metadata: mergedMetadata };
}

export function resolveAnnouncedItems(items, rank, metadata, poolName) {
  return items.map(({ Name, Type }) => {
    const matches = Object.entries(metadata).filter(([, [name, type, rarity]]) => name === Name && type === Type && rarity === rank);
    if (matches.length !== 1) throw new Error(`官方公告「${poolName}」${rank}星${Type}「${Name}」无法唯一匹配真实游戏 ID（${matches.length} 项），请检查官方养成计算器目录；禁止猜测 ID`);
    const id = Number(matches[0][0]);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`官方公告「${poolName}」物品 ${Name} 的游戏 ID 无效`);
    return id;
  });
}
