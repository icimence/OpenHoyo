// 仅由 Playwright 注入。拦截所有 Tauri IPC，不打开真实文件、账号、通知、安装器或外部网站。
export async function launch(page, options = {}) {
  const errors = [];
  page.on("response", (r) => {
    if (r.status() >= 400) console.warn(r.status(), r.url().split("?")[0]);
  });
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(String(e));
  });
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource:")) errors.push(msg.text());
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:5874)/, (r) => r.abort());
  await page.addInitScript((opts) => {
    const now = Math.floor(Date.now() / 1000);
    const role = {
      game_uid: "100000001",
      nickname: "星落",
      region_name: "天空岛",
      region: "cn_gf01",
      level: 60,
      game_biz: "hk4e_cn",
      avatar: null,
    };
    const user = {
      id: 1,
      nickname: "旅行者",
      is_oversea: false,
      game_roles: [role, { ...role, game_uid: "100000002", nickname: "霜月" }],
    };
    const note = {
      current_resin: 126,
      max_resin: 200,
      resin_recovery_time: 35520,
      remain_resin_discount_num: 2,
      resin_discount_num_limit: 3,
      finished_task_num: 3,
      total_task_num: 4,
      current_home_coin: 1640,
      max_home_coin: 2400,
      home_coin_recovery_time: 91200,
      current_expedition_num: 5,
      max_expedition_num: 5,
      fetched_at_ms: Date.now(),
      expeditions: [0, 0, 9950, 21304, 35580].map((left, i) => ({
        avatar_side_icon:
          "https://test.mihoyo.com/side/" + encodeURIComponent(["温迪", "可莉", "琴", "钟离", "刻晴"][i]),
        status: left ? "Ongoing" : "Finished",
        remained_time: left,
      })),
      transformer: { obtained: true, recovery_time: { reached: true } },
      archon_quest_progress: { is_finish_all_mainline: true, list: [] },
    };
    const wish = (name, x, y, count, max = 90) => ({
      name,
      total_count: count,
      orange_percent: count ? 5 / count : 0,
      total_orange: count ? 5 : 0,
      total_purple: count ? 30 : 0,
      total_blue: count ? count - 35 : 0,
      total_unknown: 0,
      last_orange_pull: x,
      last_purple_pull: y,
      guarantee_orange_threshold: max,
      guarantee_purple_threshold: 10,
      from_time: "2026-01-03 00:00:00",
      to_time: "2026-12-13 18:36:00",
      max_orange_pull: 78,
      min_orange_pull: 14,
      average_orange_pull: 58.6,
      average_up_orange_pull: 81.7,
      has_up: name !== "奔行世间",
      guaranteed: false,
      total_up_orange: 3,
      total_lost_orange: 2,
      orange_list: count
        ? ["琴", "温迪", "可莉", "迪卢克", "钟离"].map((name, i) => ({
            name,
            item_type: "角色",
            pull: [14, 78, 66, 75, 60][i],
            time: "2026-0" + (i + 1) + "-12 12:00:00",
            is_up: i !== 0 && i !== 3,
          }))
        : [],
    });
    const stats = {
      uid: role.game_uid,
      total_count: 959,
      avatar_wish: wish("角色活动祈愿", 62, 6, 355),
      weapon_wish: wish("神铸赋形", 17, 3, 310, 80),
      standard_wish: wish("奔行世间", 1, 7, 294),
      chronicled_wish: wish("集录祈愿", 0, 0, 0),
      history: [],
      event_history: [],
      avatars: [],
      weapons: [],
    };
    if (opts.smallSlice) {
      stats.total_count += 2798 - stats.avatar_wish.total_count;
      Object.assign(stats.avatar_wish, {
        total_count: 2798,
        total_orange: 45,
        total_purple: 322,
        total_blue: 2431,
        orange_percent: 45 / 2798,
      });
    }
    const names = ["温迪", "可莉", "琴", "迪卢克", "钟离", "甘雨", "魈", "刻晴", "胡桃", "七七"];
    const weapons = ["天空之翼", "四风原典", "天空之刃", "天空之卷", "天空之傲"];
    stats.weapon_wish.orange_list = stats.weapon_wish.orange_list.map((o, i) => ({
      ...o,
      item_type: "武器",
      name: weapons[i],
      time: o.time.replace("-12 ", "-06 "),
    }));
    stats.standard_wish.orange_list = stats.standard_wish.orange_list.map((o, i) => ({
      ...o,
      name: ["琴", "迪卢克", "刻晴", "七七", "琴"][i],
      time: o.time.replace("-12 ", "-03 "),
    }));
    if (opts.manyFiveStars) {
      const avatar = stats.avatar_wish;
      const examples = [
        "琴",
        "温迪",
        "可莉",
        "迪卢克",
        "钟离",
        "甘雨",
        "魈",
        "刻晴",
        "胡桃",
        "七七",
        "玛薇卡",
        "芙宁娜",
        "纳西妲",
        "申鹤",
        "夜兰",
        "雷电将军",
        "可莉",
        "甘雨",
      ];
      const pulls = [14, 78, 66, 75, 60, 31, 78, 64, 82, 27, 49, 78, 81, 36, 7, 54, 73, 69];
      avatar.orange_list = examples.map((name, i) => ({
        name,
        item_type: "角色",
        pull: pulls[i],
        time: new Date(Date.UTC(2026, 0, 1 + i * 19)).toISOString().slice(0, 10) + " 14:00:00",
        is_up: ![0, 3, 7, 9].includes(i),
      }));
      avatar.total_count = pulls.reduce((n, v) => n + v, 0) + avatar.last_orange_pull;
      avatar.total_orange = pulls.length;
      avatar.total_up_orange = 14;
      avatar.total_lost_orange = 4;
      avatar.average_orange_pull = (avatar.total_count - avatar.last_orange_pull) / avatar.total_orange;
      avatar.average_up_orange_pull = (avatar.total_count - avatar.last_orange_pull) / avatar.total_up_orange;
      avatar.max_orange_pull = Math.max(...pulls);
      avatar.min_orange_pull = Math.min(...pulls);
      avatar.total_purple = 136;
      avatar.total_blue = avatar.total_count - avatar.total_purple - avatar.total_orange;
      stats.total_count = avatar.total_count + 604;
      stats.weapon_wish.average_orange_pull = 49.4;
      stats.weapon_wish.average_up_orange_pull = 82.3;
      stats.standard_wish.average_orange_pull = 58.6;
    }
    if (opts.single) {
      stats.total_count = 1;
      stats.avatar_wish = {
        ...wish("角色活动祈愿", 0, 1, 1),
        total_orange: 1,
        total_purple: 0,
        total_blue: 0,
        total_up_orange: 1,
        total_lost_orange: 0,
        min_orange_pull: 1,
        max_orange_pull: 1,
        average_orange_pull: 1,
        average_up_orange_pull: 1,
        from_time: "2025-01-01 10:00:00",
        to_time: "2025-01-01 10:00:00",
        orange_list: [{ name: "玛薇卡", item_type: "角色", pull: 1, time: "2025-01-01 10:00:00", is_up: true }],
      };
      stats.weapon_wish = wish("神铸赋形", 0, 0, 0, 80);
      stats.standard_wish = wish("奔行世间", 0, 0, 0);
    }
    if (opts.chronicled) {
      stats.chronicled_wish = { ...wish("集录祈愿", 12, 2, 305), has_up: false };
      stats.total_count += 305;
    }
    const item = (name, i) => ({ name, count: 10 - i, rank_type: 5 });
    stats.avatars = names.map(item);
    stats.weapons = weapons.map(item);
    const countByPool = [355, 310, 294];
    stats.history = [301, 302, 200].map((type, idx) => ({
      query_type: type,
      name: ["角色活动", "武器活动", "常驻"][idx],
      groups: [
        {
          items: Array.from({ length: opts.large ? 8000 : countByPool[idx] }, (_, i) => ({
            name: idx === 1 ? weapons[i % weapons.length] : names[i % names.length],
            item_type: idx === 1 ? "武器" : "角色",
            rank_type: i % 33 === 0 ? 5 : 4,
            time: new Date(Date.UTC(2026, 0, 1 + (i % 335), 11, 0, 0))
              .toISOString()
              .slice(0, 19)
              .replace("T", " "),
            timezone: 8,
          })),
        },
      ],
    }));
    if (opts.multipleYears) stats.history[0].groups[0].items[0].time = "2025-12-31 12:00:00";
    stats.event_history = names.map((name, i) => ({
      name: "活动 " + (i + 1),
      version: "测试",
      from: "2026-" + String(10 - i).padStart(2, "0") + "-01 00:00:00",
      to: "2026-" + String(10 - i).padStart(2, "0") + "-19 23:59:59",
      query_type: 301,
      total_count: 12 + i,
      items: [name, "安柏"].map(item),
      up_orange: [name].map(item),
      up_purple: [{ name: "安柏", count: 1, rank_type: 4 }],
    }));
    const avatarList = names.map((name, i) => ({
      id: [10000022, 10000029, 10000003, 10000016, 10000030, 10000037, 10000026, 10000042, 10000046, 10000035][i],
      name,
      level: 90 - i,
      element: ["Anemo", "Pyro", "Anemo", "Pyro", "Geo", "Cryo", "Anemo", "Electro", "Pyro", "Cryo"][i],
      fetter: 10,
      actived_constellation_num: 2,
      rarity: 5,
      icon: "https://test.mihoyo.com/" + encodeURIComponent(name),
      side_icon: "https://test.mihoyo.com/side/" + encodeURIComponent(name),
      weapon: { id: 15501, name: "天空之翼", type: 12, rarity: 5, level: 90, affix_level: 1, desc: "武器说明" },
    }));
    const avatarData = {
      list: { list: avatarList },
      detail: {
        list: avatarList.map((base) => ({
          base,
          weapon: base.weapon,
          skills: ["普通攻击", "元素战技", "元素爆发"].map((name) => ({
            name,
            skill_type: 1,
            desc: "<color=#88ccff>技能描述</color>",
            level: 9,
          })),
          constellations: Array.from({ length: 6 }, (_, i) => ({
            name: "命座 " + (i + 1),
            effect: "命座说明",
            pos: i + 1,
            is_actived: i < 2,
          })),
          selected_properties: [2000, 2001, 2002, 28, 20, 22].map((property_type, i) => ({
            property_type,
            base: "100",
            add: "45",
            final: String(145 + i),
          })),
          relics: ["花", "羽", "沙", "杯", "冠"].map((name, i) => ({
            name,
            pos: i + 1,
            level: 20,
            rarity: 5,
            set: { name: "测试套装" },
            main_property: { property_type: 2000, value: "4780" },
            sub_property_list: [{ property_type: 20, value: i + 3 + ".5%", times: 1 }],
          })),
        })),
      },
    };
    if (opts.training) {
      avatarList[0].level = 80;
      avatarList[0].weapon.level = 70;
      avatarList[0].promote_level = 5;
      avatarData.detail.list[0].skills.forEach((s, i) => {
        s.skill_id = [10221, 10224, 10225][i];
        s.level = [6, 7, 8][i];
      });
    }
    window.avatarData = avatarData;
    window.plans = {};
    let revision = 0;
    const reminders = {
      settings: {
        resin: { enabled: true, thresholds: [{ value: 180, enabled: true }] },
        home_coin: { enabled: true, thresholds: [{ value: 2400, enabled: true }] },
        expeditions: true,
      },
      snapshot: note,
      jobs: [],
      error: null,
    };
    const status = {
      guide_step: opts.guide ? 0 : 4,
      data_dir: "C:\\FrostDance\\Data",
      is_default_dir: true,
      enabled: false,
      preload: opts.downloads ? ["wiki", "records"] : ["wiki"],
      paused: false,
      cache_files: 0,
      cache_bytes: 0,
      downloading: false,
      groups: [
        { key: "wiki", name: "角色与武器图标", description: "祈愿记录与角色列表使用的图像", fulfilled_at: 0 },
        ...(opts.downloads ? [{ key: "records", name: "角色、装备与战绩图片", description: "天赋、命座与圣遗物", fulfilled_at: 0 }] : []),
      ],
    };
    const estimate = opts.sizePreview ?? [
      { key: "wiki", total: 100, cached: 20, total_bytes: 10 * 1048576, remaining_bytes: 8 * 1048576 },
      ...(opts.downloads ? [{ key: "records", total: 400, cached: 0, total_bytes: 40 * 1048576, remaining_bytes: 40 * 1048576 }] : []),
    ];
    window.downloadBatches = [];
    const feed = {
      announcement_error: null,
      pools: [
        { gacha_type: 301, name: "杯装之诗", version: "测试", end_time: now + 7 * 86400, names: ["温迪", "可莉"] },
        {
          gacha_type: 302,
          name: "神铸赋形",
          version: "测试",
          end_time: now + 7 * 86400,
          names: ["天空之翼", "四风原典"],
        },
      ],
      announcements: Array.from({ length: 16 }, (_, i) => ({
        id: String(i + 1),
        date: "2026-12-21",
        category: i % 2 ? "公告" : "活动",
        title: [
          "「神铸赋形」活动祈愿",
          "版本更新说明",
          "「杯装之诗」活动祈愿",
          "游戏问题修复说明",
          "冒险助力礼包限时上架",
        ][i % 5],
        content: "<p>公告正文示例</p><script>window.untrusted=true</script>",
      })),
    };
    function periods(kind) {
      if (opts.sparse) {
        if (kind === "abyss") return [{ schedule_id: 12, total_star: 36 }];
        if (kind === "theater") return [{ schedule: { schedule_id: 13 }, has_data: true }];
        return [{ schedule: { schedule_id: 14 }, single: { has_data: true } }];
      }
      return Array.from({ length: 5 }, (_, i) => {
        const schedule = {
          schedule_id: 84 - i,
          start_time: now - 3600 - i * 864000,
          end_time: now + 850000 - i * 864000,
          is_valid: true,
        };
        if (kind === "abyss")
          return {
            ...schedule,
            is_unlock: true,
            max_floor: "12-3",
            total_star: [36, 33, 35, 27, 32][i],
            total_battle_times: 17,
            reveal_rank: [],
            defeat_rank: [],
            damage_rank: [],
            take_damage_rank: [],
            energy_skill_rank: [],
            normal_skill_rank: [],
            floors: [9, 10, 11, 12].map((index) => ({
              index,
              star: opts.partialStars ? 8 : 9,
              max_star: 9,
              settle_time: now - 50,
              levels: [{ index: 1, star: opts.partialStars ? 2 : 3, max_star: 3, battles: [] }],
            })),
          };
        if (kind === "theater")
          return {
            schedule,
            has_data: true,
            stat: { max_round_id: 10 - i, difficulty_id: 4, medal_num: 8, coin_num: 460, rent_cnt: 1 },
            detail: {
              fight_statistics: { total_use_time: 480 },
              backup_avatars: [],
              rounds_data: opts.partialStars
                ? [true, false].map((is_get_medal, j) => ({
                    round_id: j + 1,
                    is_get_medal,
                    finish_time: now,
                    avatars: [],
                    enemies: [],
                    choice_cards: [],
                  }))
                : [],
            },
          };
        return {
          schedule,
          single: {
            has_data: true,
            best: { difficulty: 5 - i, seconds: 135 },
            challenge: [35, 46, 54].map((second) => ({
              second,
              monster: { name: "试炼敌人", level: 100, desc: [], tags: [] },
              teams: [],
              best_avatar: [],
            })),
          },
          mp: { has_data: false, challenge: [] },
          blings: avatarList.slice(0, 2).map(({ name, icon, rarity }, j) => ({
            name, image: icon, rarity, is_plus: j === 0,
          })),
        };
      });
    }
    localStorage.setItem("hoyo-theme", opts.dark ? "dark" : "light");
    if (opts.mobile) {
      Object.defineProperty(navigator, "userAgent", { value: "Android 15" });
      window.nativeInsets = { top: 28, bottom: 22, left: 0, right: 0 };
      window.HoyoAndroid = {
        insets: () => JSON.stringify(window.nativeInsets),
        moveToBack: () => {
          window.background = true;
        },
      };
    }
    if (opts.browser) return;
    window.isTauri = true;
    window.commands = [];
    const callbacks = new Map();
    const listeners = new Map();
    const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    window.emitTest = (event, payload) => {
      for (const cb of listeners.get(event) ?? []) callbacks.get(cb)?.({ event, payload });
    };
    if (opts.large) stats.total_count = 24000;
    if (opts.unknown) stats.avatar_wish.total_unknown = 1;
    let signedIn = !opts.guest;
    let backIndex = 0;
    let seq = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      convertFileSrc: (path) =>
        path.includes("e20200928calculate/") ? "" : path.startsWith("u/")
          ? "/gacha-icons/" + path.split("/").at(-1) + ".webp" + (path.includes("/side/") ? "?side" : "")
          : "/gacha-icons/" + encodeURIComponent(path.slice(5)) + ".webp",
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback(cb) {
        callbacks.set(++seq, cb);
        return seq;
      },
      unregisterCallback(id) {
        callbacks.delete(id);
      },
      async invoke(command, args) {
        window.commands.push(command);
        switch (command) {
          case "plugin:notification|is_permission_granted":
            return true;
          case "reminder_status":
            return reminders;
          case "reminder_save":
            reminders.settings = args.settings;
            return reminders;
          case "reminder_resume":
          case "reminder_test":
            return;
          case "avatar_property_cache":
            return { data: structuredClone(avatarData), updated_at: Date.now() - (window.staleTraining ? 500000 : 0) };
          case "avatar_property_refresh":
            if (window.syncFailed) throw { code: -1, message: "角色同步失败" };
            if (window.finishTraining) {
              avatarData.list.list[0].level = 90;
              avatarData.detail.list[0].skills.forEach(s => { s.level = 10; });
              window.staleTraining = false;
            }
            return structuredClone(avatarData);
          case "cultivation_list":
            return structuredClone(window.plans[args.userId + ":" + args.gameUid] ?? []);
          case "cultivation_change": {
            const key = args.userId + ":" + args.gameUid;
            const plans = window.plans[key] ?? [];
            const target = args.target;
            const old = plans.find(p => p.target.avatar_id === target.avatar_id && p.target.element === target.element);
            if ((old?.revision ?? 0) !== args.expected) throw { code: -8, message: "计划已变化" };
            const rest = plans.filter(p => p !== old);
            if (args.action !== "remove") rest.unshift({
              target, revision: ++revision, completed_at: args.action === "complete" ? Date.now() : null,
              weapon_done: args.action !== "save" && !!target.weapon,
            });
            window.plans[key] = rest;
            return structuredClone(rest);
          }
          case "gacha_countdown":
            return [...names, ...weapons].map((name, i) => ({
              name,
              days: 20 + i,
              rank_type: 5,
              item_type: names.includes(name) ? "角色" : "武器",
              last_up: "2026-08-01",
              version: "测试",
            }));
          case "guide_set_step":
            status.guide_step = args.step;
            return;
          case "static_res_set_enabled":
            status.enabled = args.enabled;
            status.paused = false;
            if (args.groups) status.preload = args.groups;
            return;
          case "static_res_estimate":
            return structuredClone(estimate);
          case "static_res_activity":
            return { downloading: status.downloading, items: [] };
          case "static_res_cancel":
            status.paused = true;
            return;
          case "static_res_download": {
            window.downloadBatches.push(args.groups);
            status.downloading = true;
            for (const key of args.groups) {
              const g = estimate.find(x => x.key === key);
              window.emitTest("static://progress", { key, done: g.cached, total: g.total, failed: 0, bytes: 0,
                state: "running", message: "" });
            }
            if (opts.downloads) await later(1300);
            const results = args.groups.map(key => {
              const g = estimate.find(x => x.key === key);
              const failed = !!opts.failedDownload && key === "records" && window.downloadBatches.length === 1;
              const bytes = status.paused ? 0 : g.remaining_bytes;
              if (!status.paused) {
                g.cached = g.total - Number(failed);
                g.remaining_bytes = failed ? 104858 : 0;
                status.cache_bytes += bytes - g.remaining_bytes;
              }
              const row = { key, done: g.cached, total: g.total, failed: Number(failed), bytes,
                state: status.paused ? "cancelled" : failed ? "failed" : "done", message: "" };
              window.emitTest("static://progress", row);
              return row;
            });
            status.cache_files = estimate.reduce((n, e) => n + e.cached, 0);
            status.downloading = false;
            window.emitTest("static://idle");
            return results;
          }
          case "plugin:app|register_listener":
            window.back = () => callbacks.get(args.handler.id)({ message: {}, index: backIndex++ });
            return;
          case "plugin:app|version":
            return "0.2.9";
          case "plugin:event|listen":
            if (!listeners.has(args.event)) listeners.set(args.event, new Set());
            listeners.get(args.event).add(args.handler);
            return args.handler;
          case "plugin:event|unlisten":
            listeners.get(args.event)?.delete(args.eventId);
            return;
          case "uigf_import":
            window.emitTest("uigf://progress", { uid: role.game_uid, processed: 42, total: 84 });
            await later(1050);
            return { accounts: [{ uid: role.game_uid, inserted: 42, skipped: 42, repaired: 0 }] };
          case "uigf_export":
            return "测试文件.json";
          case "gacha_refresh_by_manual":
            window.emitTest("gacha://progress", { gacha_type: 301, fetched: 58, items: [] });
            await later(750);
            return role.game_uid;
          case "mobile_captcha_send":
            return { status: "sent", action_type: "test", countdown: 3 };
          case "mobile_captcha_login":
            signedIn = true;
            return { status: "ok", user };
          case "cookie_login":
            signedIn = true;
            return user;
          case "update_notice":
            return { version: "0.2.9", gray: 10 };
          case "ensure_storage":
            if (opts.storageFailure && !window.storageRestored)
              throw { code: -62, message: "请恢复原来的 users.db" };
            return;
          case "static_res_status":
            return structuredClone(status);
          case "static_res_activity":
            return { downloading: false, items: [] };
          case "list_users":
            return !signedIn ? [] : opts.multiple ? [user, { ...user, id: 2, nickname: "第二个账号" }] : [user];
          case "refresh_role_avatar":
            return user;
          case "home_feed":
            return feed;
          case "daily_note":
            return note;
          case "gacha_archives":
            if (opts.multipleArchives)
              return [
                { uid: role.game_uid, id: 1 },
                { uid: "123456789", id: 2 },
              ];
            return opts.empty ? [] : [{ uid: role.game_uid, id: 1 }];
          case "gacha_statistics":
            return stats;
          case "chronicle_list":
          case "chronicle_refresh":
            return periods(args.kind);
          case "qr_login_create":
            return { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' };
          case "qr_login_poll":
            return { status: "Init" };
          default:
            if (!command.startsWith("plugin:")) throw Error("未模拟调用 " + command);
        }
      },
    };
  }, options);
  await page.goto("/");
  return errors;
}
