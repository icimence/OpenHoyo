//! 引导、设置和实际下载使用同一份清单。基础图片不依赖用户是否已经登录或看过某个页面。
use super::{complete_parts, ext_of, is_official, record_urls, AppState, StaticRes};
use crate::response::{ApiError, ApiResult};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

#[derive(Deserialize)]
struct Manifest {
    wiki: BTreeMap<String, (String, u64)>,
    images: Vec<(String, u64)>,
}

fn manifest() -> ApiResult<&'static Manifest> {
    static DATA: OnceLock<ApiResult<Manifest>> = OnceLock::new();
    DATA.get_or_init(|| {
        serde_json::from_str(include_str!("../data/static_images.json"))
            .map_err(|_| ApiError::retcode(-40, "内置图片清单无法读取"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

/// 战绩偶尔为同一张公共图标附带缩放参数。只对版本清单中确有原图的地址复用缓存，
/// 不碰带签名的个人图片或其他动态资源。
pub(super) fn canonical_url(url: &str) -> &str {
    let Some((path, _)) = url.split_once('?') else {
        return url;
    };
    if manifest().is_ok_and(|m| {
        m.images
            .binary_search_by(|(u, _)| u.as_str().cmp(path))
            .is_ok()
    }) {
        path
    } else {
        url
    }
}

#[derive(Serialize, Clone, Default)]
pub struct Estimate {
    pub key: String,
    pub total: usize,
    pub cached: usize,
    pub total_bytes: u64,
    pub remaining_bytes: u64,
}

pub struct Job {
    pub path: PathBuf,
    pub url: String,
    pub size: Option<u64>,
}

pub struct Plan {
    pub estimate: Estimate,
    pub pending: Vec<Job>,
    pub wiki_index: Option<HashMap<String, String>>,
}

fn valid_size(path: &Path) -> Option<u64> {
    let mut f = std::fs::File::open(path).ok()?;
    let n = f.metadata().ok()?.len();
    if n > crate::http::MAX_IMAGE_BYTES as u64 {
        return None;
    }
    let mut head = [0; 17];
    f.read_exact(&mut head).ok()?;
    let mut tail = [0; 12];
    f.seek(SeekFrom::End(-12)).ok()?;
    f.read_exact(&mut tail).ok()?;
    complete_parts(&head, &tail, n).then_some(n)
}

impl Plan {
    fn new(key: &str, jobs: Vec<Job>, typical: u64) -> Self {
        let mut estimate = Estimate {
            key: key.into(),
            total: jobs.len(),
            ..Default::default()
        };
        let mut pending = Vec::new();
        for job in jobs {
            if let Some(actual) = valid_size(&job.path) {
                estimate.cached += 1;
                estimate.total_bytes += actual;
            } else {
                let size = job.size.unwrap_or(typical);
                estimate.total_bytes += size;
                estimate.remaining_bytes += size;
                pending.push(job);
            }
        }
        Self {
            estimate,
            pending,
            wiki_index: None,
        }
    }
}

fn wiki(res: &StaticRes, data: &Manifest) -> ApiResult<Plan> {
    let dir = res.wiki_dir();
    let mut index = HashMap::new();
    let mut jobs = vec![];
    for (name, (url, size)) in &data.wiki {
        if !is_official(url) {
            return Err(ApiError::retcode(-40, "图鉴地址不在米哈游官方域名内"));
        }
        // 沿用旧缓存文件名，升级后已完整的图片不会重复下载。
        let safe = name.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
        let file = format!("{safe}.{}", ext_of(url));
        jobs.push(Job {
            path: dir.join(&file),
            url: url.clone(),
            size: Some(*size),
        });
        index.insert(name.clone(), file);
    }
    let mut plan = Plan::new("wiki", jobs, 0);
    plan.wiki_index = Some(index);
    Ok(plan)
}

fn records(
    state: &AppState,
    res: &StaticRes,
    data: &Manifest,
    incremental: bool,
    remember: bool,
) -> ApiResult<Plan> {
    let mut urls = BTreeMap::new();
    let mut bytes = 0;
    let dynamic = record_urls(state)?;
    let mut seen = res.known_records.lock().unwrap();
    for (url, size) in &data.images {
        if !is_official(url) {
            return Err(ApiError::retcode(-40, "角色图片地址不在米哈游官方域名内"));
        }
        bytes += size;
        if !incremental {
            urls.insert(url.as_str(), Some(*size));
        }
    }
    if remember && !incremental {
        *seen = data
            .images
            .iter()
            .map(|(url, _)| url.clone())
            .collect::<HashSet<_>>();
    }
    for url in &dynamic {
        let canonical = canonical_url(url);
        if !incremental || !seen.contains(canonical) {
            urls.entry(canonical).or_insert(None);
            if remember {
                seen.insert(canonical.to_owned());
            }
        }
    }
    drop(seen);
    // 账号专属头像等事先不知道大小的文件，按同类官方图片的平均值预估。
    let typical = bytes / data.images.len().max(1) as u64;
    let jobs = urls
        .into_iter()
        .map(|(url, size)| Job {
            path: res.cache_path(url),
            url: url.to_string(),
            size,
        })
        .collect();
    Ok(Plan::new("records", jobs, typical))
}

pub fn prepare(
    state: &AppState,
    res: &StaticRes,
    key: &str,
    incremental: bool,
    remember: bool,
) -> ApiResult<Plan> {
    let data = manifest()?;
    match key {
        "wiki" => wiki(res, data),
        "records" => records(state, res, data, incremental, remember),
        _ => Err(ApiError::retcode(-40, "未知图片分组")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::static_res::{download_one, DOWNLOAD_CONCURRENCY, GROUPS};
    use std::sync::Arc;

    struct Temp(std::path::PathBuf);
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn environment() -> (Temp, AppState, StaticRes) {
        let path = std::env::temp_dir().join(format!("frostdance-images-{}", uuid::Uuid::new_v4()));
        let db = rusqlite::Connection::open_in_memory().unwrap();
        crate::store::init(&db).unwrap();
        crate::game_record::init_tables(&db).unwrap();
        crate::reminders::init(&db).unwrap();
        let res = StaticRes::new(path.clone(), path.clone(), &db);
        (Temp(path), AppState::new(db), res)
    }

    #[test]
    fn bootstrap_before_login_and_incremental_records() {
        let (_tmp, state, res) = environment();
        let first = prepare(&state, &res, "records", false, true).unwrap();
        assert!(first.estimate.total >= 2500);
        assert_eq!(first.estimate.total, first.pending.len());
        assert_eq!(first.estimate.remaining_bytes, first.estimate.total_bytes);
        let wiki = prepare(&state, &res, "wiki", false, false).unwrap();
        assert!(wiki.estimate.total >= 380);
        assert_eq!(wiki.wiki_index.unwrap().len(), wiki.pending.len());
        let existing = first.pending[0].url.clone();
        let url = "https://act-webstatic.mihoyo.com/extra/profile.png";
        let data = serde_json::json!({
            "index": {
                "role": {"game_head_icon": url, "duplicate": url},
                "world_explorations": [{
                    "icon": "https://act-webstatic.mihoyo.com/game_record/genshin/city_icon/UI_ChapterIcon_Nata.png",
                    "offerings": [{"icon": "https://act-webstatic.mihoyo.com/game_record/genshin/city_icon/UI_ChapterOffering_SkyTempleMemoryCore.png"}]
                }]
            },
            "ignored": "https://example.org/ignored.png",
            "character": existing, "side_icon": format!("{existing}?width=32")
        });
        assert_eq!(
            canonical_url("https://act-webstatic.mihoyo.com/other.png?a=1"),
            "https://act-webstatic.mihoyo.com/other.png?a=1"
        );
        crate::game_record::save_period(
            &state.db.lock().unwrap(),
            1,
            "A",
            "avatar_property",
            0,
            &data,
            1,
        )
        .unwrap();
        let extra = prepare(&state, &res, "records", true, true).unwrap();
        assert_eq!(extra.pending.len(), 1);
        assert_eq!(extra.pending[0].url, url);
        assert!(prepare(&state, &res, "records", true, true)
            .unwrap()
            .pending
            .is_empty());
        assert_eq!(
            prepare(&state, &res, "records", false, false)
                .unwrap()
                .estimate
                .total,
            first.estimate.total + 1
        );
    }

    #[test]
    fn resume_skips_only_complete_files() {
        let (_tmp, _, res) = environment();
        let url = "https://act-webstatic.mihoyo.com/x.png";
        let path = res.cache_path(url);
        let png = include_bytes!("../../../public/app-icon.png");
        let len = png.len() as u64;
        let evaluate = || {
            Plan::new(
                "records",
                vec![Job {
                    path: path.clone(),
                    url: url.into(),
                    size: Some(len),
                }],
                10,
            )
        };
        assert_eq!(evaluate().estimate.remaining_bytes, len);
        crate::static_res::write_atomic(&path, &png[..32]).unwrap();
        assert_eq!(evaluate().pending.len(), 1);
        crate::static_res::write_atomic(&path, &vec![0; png.len()]).unwrap();
        assert_eq!(evaluate().pending.len(), 1);
        crate::static_res::write_atomic(&path, png).unwrap();
        assert!(evaluate().pending.is_empty());
        assert_eq!(evaluate().estimate.remaining_bytes, 0);
        assert_eq!(evaluate().estimate.cached, 1);
        let compressed = Plan::new(
            "records",
            vec![Job {
                path,
                url: url.into(),
                size: Some(len - 100),
            }],
            0,
        );
        assert_eq!(compressed.estimate.remaining_bytes, 0);
        assert_eq!(compressed.estimate.total_bytes, len);
    }

    #[tokio::test]
    #[ignore = "从米哈游官方 CDN 下载完整图片清单到独立临时目录，不读取用户数据"]
    async fn download_official_catalog_once() {
        let (_tmp, state, res) = environment();
        let state = Arc::new(state);
        let res = Arc::new(res);
        for group in GROUPS {
            let plan = prepare(&state, &res, group.key, false, true).unwrap();
            let mut tasks = tokio::task::JoinSet::new();
            let mut jobs = plan.pending.into_iter();
            let mut bytes = 0;
            let mut done = 0;
            let mut issues = Vec::new();
            loop {
                while tasks.len() < DOWNLOAD_CONCURRENCY {
                    let Some(job) = jobs.next() else {
                        break;
                    };
                    let r = res.clone();
                    let s = state.clone();
                    tasks.spawn(async move { download_one(&r, &s, job).await });
                }
                let Some(outcome) = tasks.join_next().await else {
                    break;
                };
                match outcome.unwrap() {
                    Ok(n) => bytes += n,
                    Err(e) => {
                        if issues.len() < 5 {
                            println!("下载问题 {e}");
                        }
                        issues.push(e);
                    }
                }
                done += 1;
                if done % 200 == 0 {
                    println!("{} {}/{}", group.key, done, plan.estimate.total);
                }
            }
            println!(
                "{} {} images, {} bytes, {} errors",
                group.key,
                done,
                bytes,
                issues.len()
            );
            assert!(issues.is_empty(), "{issues:?}");
            let second = prepare(&state, &res, group.key, false, false).unwrap();
            assert_eq!(bytes, second.estimate.total_bytes);
            assert!(bytes.abs_diff(plan.estimate.total_bytes) < bytes / 20);
            assert!(second.pending.is_empty());
            assert_eq!(second.estimate.remaining_bytes, 0);
        }
    }
}
